// LLM client (port of backend/llm.py), on the Vercel AI SDK.
//
// The model only ever *labels* or *maps* things the code already has (categories for statement
// lines, which column is which in an unknown CSV, a short summary of numbers computed in code); it
// never produces the numbers the score uses. Everything that calls it must work without it:
// defaultClient() returns null when the model is off or unreachable (rules-only mode), and any
// failure inside chatJson throws LLMUnavailable, which callers turn into a rules-only result plus
// a warning.

import { generateText, jsonSchema, Output, type LanguageModel, type Schema } from "ai";
import { createOllama } from "ollama-ai-provider-v2";
import { z, type ZodType } from "zod";

/** Ollama isn't running, the model isn't pulled, or the reply wasn't the JSON we asked for. */
export class LLMUnavailable extends Error {}

/** A schema that asks the model for `sent` (with all its constraints) but accepts any reply that
 * `accept` reads. Python sends the constraints and then skips or truncates what violates them
 * item by item; validating with `sent` would throw the whole reply away instead. */
export function lenientSchema<T>(sent: ZodType, accept: ZodType<T>): Schema<T> {
  return jsonSchema<T>(z.toJSONSchema(sent, { target: "draft-7" }) as Parameters<typeof jsonSchema>[0], {
    validate: (value) => {
      const r = accept.safeParse(value);
      return r.success ? { success: true, value: r.data } : { success: false, error: r.error };
    },
  });
}

export interface LLMClient {
  /** The model's name, part of the cache keys. */
  readonly model: string;
  /** A Zod schema gives a typed reply; a plain JSON schema (the tabular hook's) gives an object. */
  chatJson<T>(system: string, user: string, schema: ZodType<T> | Schema<T>): Promise<T>;
  chatJson(system: string, user: string, schema: object): Promise<Record<string, unknown>>;
}

export class AiSdkClient implements LLMClient {
  readonly model: string;
  private readonly languageModel: LanguageModel;
  private readonly timeoutMs: number;
  private readonly providerOptions: ProviderOptions;

  constructor(model: string, languageModel: LanguageModel, timeoutMs = 180_000, providerOptions: ProviderOptions = {}) {
    this.model = model;
    this.languageModel = languageModel;
    this.timeoutMs = timeoutMs;
    this.providerOptions = providerOptions;
  }

  chatJson<T>(system: string, user: string, schema: ZodType<T> | Schema<T>): Promise<T>;
  chatJson(system: string, user: string, schema: object): Promise<Record<string, unknown>>;
  async chatJson(system: string, user: string, schema: object): Promise<unknown> {
    // Zod and AI SDK schemas go through as they are; anything else is a plain JSON schema.
    const ready = "_zod" in schema || "jsonSchema" in schema;
    try {
      const { output } = await generateText({
        model: this.languageModel,
        system,
        prompt: user,
        output: Output.object({ schema: ready ? (schema as ZodType) : jsonSchema(schema as Parameters<typeof jsonSchema>[0]) }),
        temperature: 0,
        maxRetries: 0, // like the Python client: one try, then rules-only
        timeout: this.timeoutMs,
        providerOptions: this.providerOptions,
      });
      return output;
    } catch (exc) {
      throw new LLMUnavailable(exc instanceof Error ? exc.message : String(exc));
    }
  }
}

type Env = Record<string, string | undefined>;
type ProviderOptions = NonNullable<Parameters<typeof generateText>[0]["providerOptions"]>;

/** The one place that knows the providers. LLM_PROVIDER picks it (default "ollama"), LLM_MODEL the
 * model. Adding Vertex later is one more `case` that returns its provider's model. */
export function createClient(env: Env = process.env): AiSdkClient {
  const provider = env.LLM_PROVIDER || "ollama";
  const model = env.LLM_MODEL || "gemma4:12b-mlx";
  const timeoutMs = Number(env.LLM_TIMEOUT || "180") * 1000;
  switch (provider) {
    case "ollama":
      // Ollama reads sampling settings only from `options` (the provider puts the SDK's temperature at the
      // top level of the body, where Ollama ignores it), so temperature 0 goes there, as in the Python client.
      return new AiSdkClient(model, createOllama({ baseURL: `${ollamaUrl(env)}/api` })(model), timeoutMs,
        { ollama: { think: false, options: { temperature: 0 } } });
    default:
      throw new Error(`LLM_PROVIDER desconhecido: ${provider}`);
  }
}

const ollamaUrl = (env: Env) => (env.OLLAMA_URL || "http://localhost:11434").replace(/\/+$/, "");

/** True when Ollama answers and has the model pulled. */
export async function ollamaAvailable(env: Env = process.env): Promise<boolean> {
  const model = env.LLM_MODEL || "gemma4:12b-mlx";
  try {
    const resp = await fetch(`${ollamaUrl(env)}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!resp.ok) return false;
    const body = (await resp.json()) as { models?: { name?: string }[] };
    const names = new Set((body.models ?? []).map((m) => m.name));
    return names.has(model) || names.has(`${model}:latest`);
  } catch {
    return false;
  }
}

/** The configured client, or null when the model isn't there (rules-only mode).
 * LLM_DISABLED=1 forces rules-only, e.g. in tests or on a machine without Ollama. */
export async function defaultClient(env: Env = process.env): Promise<AiSdkClient | null> {
  if (env.LLM_DISABLED === "1") return null;
  if ((env.LLM_PROVIDER || "ollama") === "ollama" && !(await ollamaAvailable(env))) return null;
  return createClient(env);
}
