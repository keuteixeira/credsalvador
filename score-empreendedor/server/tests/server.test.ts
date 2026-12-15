// Port of tests/test_server.py (basic auth, applicant vs admin), plus the router and static files.

import { mkdirSync } from "node:fs";
import { connect, type AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getConnection, initSchema } from "../src/db/database.ts";
import * as models from "../src/db/models.ts";
import { credentials, isApplicantRoute } from "../src/server.ts";
import { admin, applicant, basic, makeServer, upload, type Env } from "./helpers.ts";

let env: Env;
afterEach(() => env.app.close());

/** A request in the database, written straight to it. */
function addSubmission(e: Env, id = "r-1", answers: object = { full_name: "Maria", cnpj: "11.222.333/0001-81" }) {
  mkdirSync(join(e.dir, "data"), { recursive: true });
  const db = getConnection(e.config.dbPath);
  initSchema(db);
  models.createSubmission(db, id, JSON.stringify(answers));
  db.close();
  return id;
}

const get = (url: string, headers: Record<string, string> = {}) => env.app.inject({ method: "GET", url, headers });

describe("basic auth", () => {
  it("healthz is open", async () => {
    env = await makeServer();
    const r = await get("/healthz");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "ok" });
  });

  it("everything else needs the password", async () => {
    env = await makeServer();
    for (const headers of [{}, basic("salvador", "errada"), basic("outro", "segredo"), basic("admin", "segredo")]) {
      for (const url of ["/", "/api/submissions", "/api/nope", "/nope"]) expect((await get(url, headers)).statusCode).toBe(401);
    }
    const r = await get("/");
    expect(r.headers["www-authenticate"]).toBe('Basic realm="CredSalvador Score Empreendedor", charset="UTF-8"');
    expect(r.body).toBe("Senha necessária.");
  });

  it("applicants can send but not read", async () => {
    env = await makeServer();
    const sid = addSubmission(env);
    expect((await upload(env.app, "draft-aaaa-1111", "banca.jpg", "x", "sales")).statusCode).toBe(200);
    for (const url of ["/api/submissions", `/api/submissions/${sid}`, "/api/requests", "/api/llm/status"]) {
      const r = await get(url, applicant);
      expect(r.statusCode, url).toBe(403);
      expect(r.body).toBe("Acesso restrito à equipe.");
    }
    const outcome = await env.app.inject({ method: "POST", url: `/api/submissions/${sid}/outcome`, payload: { window: "12mo", status: "paid" }, headers: applicant });
    expect(outcome.statusCode).toBe(403);
  });

  it("the admin reads submissions", async () => {
    env = await makeServer();
    const sid = addSubmission(env);
    const listed = (await get("/api/submissions", admin)).json().submissions;
    expect(listed.map((s: { id: string }) => s.id)).toEqual([sid]);
    expect((await get("/api/submissions", basic("admin", "segredo"))).statusCode).toBe(401);
  });

  it("without an admin password nobody reads", async () => {
    env = await makeServer({ adminPassword: null });
    expect((await get("/api/submissions", basic("admin", ""))).statusCode).toBe(401);
    expect((await get("/api/submissions", applicant)).statusCode).toBe(403);
  });

  it("fails closed without a password", async () => {
    env = await makeServer({ appPassword: null });
    const r = await get("/api/submissions");
    expect(r.statusCode).toBe(503);
    expect(r.body).toBe("APP_PASSWORD não configurada.");
    expect((await get("/api/submissions", admin)).statusCode).toBe(503);
    expect((await get("/healthz")).statusCode).toBe(200);
  });

  it("the applicant route rules", () => {
    const id = "0b9a2a8e-6a7c-4a9e-9a55-6c2d7b1f0e11";
    const allowed: [string, string][] = [
      ["POST", "/api/submissions"], ["POST", "/api/uploads"], ["GET", "/api/uploads/coverage"],
      ["GET", "/api/cnpj/48192736000135/descricao"], ["GET", "/api/cnpj/48192736000135"],
      ["POST", `/api/uploads/${id}/password`], ["DELETE", `/api/uploads/${id}`], ["GET", "/"],
      ["GET", "/api/social/instagram/sabordagracinha.demo"], ["POST", "/api/submissions/"], ["GET", "/assets/a.js"],
    ];
    const denied: [string, string][] = [
      ["GET", "/api/submissions"], ["GET", "/api/requests"], ["GET", "/api/requests/x"], ["POST", "/api/requests/x/overrides"],
      ["GET", `/api/uploads/${id}/file`], ["DELETE", "/api/uploads/../../x"], ["DELETE", `/api/uploads/${id}\n`], ["GET", "/api/llm/status"],
      ["GET", "/api/cnpj/48.192.736/0001-35"], ["GET", "/api/social/instagram/" + "a".repeat(31)], ["GET", `/api/uploads/${id}`], ["PUT", "/api/submissions"],
      ["GET", "/api"],
    ];
    for (const [m, p] of allowed) expect(isApplicantRoute(m, p), `${m} ${p}`).toBe(true);
    for (const [m, p] of denied) expect(isApplicantRoute(m, p), `${m} ${p}`).toBe(false);
  });

  it("reads the Authorization header the way Python does", () => {
    const b = (s: string | Buffer) => "Basic " + Buffer.from(s).toString("base64");
    expect(credentials(b("a:b"))).toEqual(["a", "b"]);
    expect(credentials(b("a:b:c"))).toEqual(["a", "b:c"]);
    expect(credentials(b("só"))).toEqual(["só", ""]);
    expect(credentials(b("﻿a:b"))).toEqual(["﻿a", "b"]); // the BOM is part of the name
    expect(credentials("basic " + Buffer.from("a:b").toString("base64"))).toEqual(["a", "b"]);
    expect(credentials(undefined)).toBeNull();
    expect(credentials("Bearer x")).toBeNull();
    expect(credentials("Basic !!!")).toBeNull();
    expect(credentials("Basic YTpi\n")).toBeNull();
    expect(credentials("Basic YTpi=")).toBeNull(); // wrong padding
    expect(credentials(b(Buffer.from([0xff, 0x3a])))).toBeNull(); // not UTF-8
  });

  it("takes the user name and the passwords as they are, colons and accents included", async () => {
    env = await makeServer({ appUsername: "ana", appPassword: "pä ss:wörd", adminPassword: "chefe:é" });
    expect((await get("/api/uploads/coverage?draft_id=x", basic("ana", "pä ss:wörd"))).statusCode).toBe(200);
    expect((await get("/api/uploads/coverage?draft_id=x", basic("ana", "pä ss"))).statusCode).toBe(401);
    expect((await get("/api/submissions", basic("admin", "chefe:é"))).statusCode).toBe(200);
    expect((await get("/api/submissions", basic("ana", "pä ss:wörd"))).statusCode).toBe(403);
  });
});

describe("routes outside the API", () => {
  it("serves the built page and assets, 404 JSON for the rest, 405 for other methods", async () => {
    env = await makeServer();
    const page = await get("/", applicant);
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
    expect(page.body).toBe("<h1>formulario</h1>");
    expect((await get("/?design", applicant)).body).toBe("<h1>formulario</h1>");
    expect((await get("/missing.js", applicant)).json()).toEqual({ detail: "Not Found" });
    const post = await env.app.inject({ method: "POST", url: "/", headers: applicant });
    expect(post.statusCode).toBe(405);
    expect(post.json()).toEqual({ detail: "Method Not Allowed" });
    expect((await get("//api/submissions", admin)).statusCode).toBe(404); // not the files' 403
  });

  it("without a build only /healthz and the API exist", async () => {
    env = await makeServer({ frontendDist: "/nonexistent/dist" });
    expect((await get("/", applicant)).json()).toEqual({ detail: "Not Found" });
    expect((await env.app.inject({ method: "POST", url: "/healthz" })).headers.allow).toBe("GET");
    expect((await get("/api/uploads/coverage?draft_id=x", applicant)).statusCode).toBe(200);
  });
});

describe("the router answers like Starlette", () => {
  it("404 for unknown paths, 405 with Allow for a wrong method, 307 for a trailing slash", async () => {
    env = await makeServer();
    expect((await get("/api/nope", admin)).json()).toEqual({ detail: "Not Found" });
    expect((await get("/api", admin)).json()).toEqual({ detail: "Not Found" });
    const wrong = await env.app.inject({ method: "DELETE", url: "/api/requests", headers: admin });
    expect(wrong.statusCode).toBe(405);
    expect(wrong.headers.allow).toBe("GET");
    expect(wrong.json()).toEqual({ detail: "Method Not Allowed" });
    expect((await env.app.inject({ method: "HEAD", url: "/api/requests", headers: admin })).statusCode).toBe(405);
    const slash = await env.app.inject({ method: "GET", url: "/api/uploads/coverage/?draft_id=x", headers: { ...admin, host: "salvador.example", "x-forwarded-proto": "https" } });
    expect(slash.statusCode).toBe(307);
    expect(slash.headers.location).toBe("https://salvador.example/api/uploads/coverage?draft_id=x"); // trustProxy: the scheme the proxy saw
    expect((await get("/api/submissions/", admin)).statusCode).toBe(307); // not the route with an empty id
  });

  it("allows the Vite dev server's origin, on the API only", async () => {
    env = await makeServer();
    const origin = { origin: "http://localhost:5174" };
    const r = await get("/api/requests", { ...admin, ...origin });
    expect(r.headers["access-control-allow-origin"]).toBe("http://localhost:5174");
    expect(r.headers.vary).toBe("Origin");
    expect((await get("/api/requests", { ...admin, origin: "http://evil.example" })).headers["access-control-allow-origin"]).toBeUndefined();
    expect((await get("/", { ...admin, ...origin })).headers["access-control-allow-origin"]).toBeUndefined();
    const pre = await env.app.inject({ method: "OPTIONS", url: "/api/requests", headers: { ...admin, ...origin, "access-control-request-method": "PATCH", "access-control-request-headers": "content-type" } });
    expect(pre.statusCode).toBe(200);
    expect(pre.body).toBe("OK");
    expect(pre.headers["access-control-allow-methods"]).toBe("GET, POST, PATCH, DELETE");
    expect(pre.headers["access-control-allow-headers"]).toBe("content-type");
    const bad = await env.app.inject({ method: "OPTIONS", url: "/api/requests", headers: { ...admin, ...origin, "access-control-request-method": "PUT" } });
    expect([bad.statusCode, bad.body]).toEqual([400, "Disallowed CORS method"]);
  });
});

/** One request over a real socket, with the request target exactly as given (inject may normalise it). */
async function raw(target: string, headers: Record<string, string> = {}, method = "GET", body = ""): Promise<{ status: number; head: string; body: string }> {
  if (!env.app.server.listening) await env.app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = env.app.server.address() as AddressInfo;
  const lines = [`${method} ${target} HTTP/1.1`, "Host: x", "Connection: close", ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", body];
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(lines.join("\r\n")));
    let data = "";
    socket.on("data", (d) => (data += d));
    socket.on("error", reject);
    socket.on("close", () => {
      const [head = "", ...rest] = data.split("\r\n\r\n");
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(head)?.[1]), head, body: rest.join("\r\n\r\n") });
    });
  });
}

describe("auth and routing agree on the path", () => {
  const staff = (id: string) => ["/api/requests", `/api/submissions/${id}`, "/api/submissions", "/api/llm/status"];

  it("an absolute-form request target is no way round the staff routes", async () => {
    env = await makeServer();
    const id = addSubmission(env);
    const targets = staff(id).flatMap((p) => [`http://x${p}`, `HTTP://x${p}`, `http://x:80${p}?a=1`, `https://x${p}`]);
    for (const t of targets) {
      expect((await raw(t, applicant)).status, `applicant ${t}`).toBe(403);
      expect((await raw(t)).status, `anonymous ${t}`).toBe(401);
      const plain = await raw(t.replace(/^[a-z]+:\/\/[^/]*/i, "").replace(/\?.*/, ""), admin);
      const viaAbsolute = await raw(t, admin);
      expect([viaAbsolute.status, viaAbsolute.body], `admin ${t}`).toEqual([plain.status, plain.body]);
      expect(viaAbsolute.status).toBe(200);
    }
    // What the applicant may do still works in absolute form.
    expect((await raw("http://x/api/uploads/coverage?draft_id=d", applicant)).status).toBe(200);
  });

  it("answers 400 to a target with no path", async () => {
    env = await makeServer();
    for (const t of ["*", "x:80", "x"]) expect((await raw(t, applicant, t === "*" ? "OPTIONS" : "GET")).status, t).toBe(400);
  });

  it("odd spellings of a staff path never reach the route with the applicant password", async () => {
    env = await makeServer();
    const id = addSubmission(env);
    const paths = [
      "/api/requests/", "//api/requests", "/api//requests", "/api/./requests", "/api/x/../requests", "/./api/requests", "/api/%72equests",
      "/api/requests%2F", `/api%2Fsubmissions/${id}`, `/api/submissions%2F${id}`, "/api/requests?x=/api/uploads", "/api/uploads/coverage/../../requests",
      "/api/uploads/coverage/..%2F..%2Frequests", "/api/requests;x", "/api/requests%00", "/api/requests#x", "/%2e%2e/api/requests", "/api/requests/.",
    ];
    for (const p of paths) {
      const r = await raw(p, applicant);
      expect([403, 404, 307, 400], `${p} -> ${r.status}`).toContain(r.status);
      expect(r.body, p).not.toContain("Maria");
      expect(r.body, p).not.toContain('"requests"');
    }
  });
});

describe("the analyst's request routes stay behind the admin login", () => {
  it("no spelling of their path gets applicant credentials a 2xx or a 307, or any stored data", async () => {
    env = await makeServer();
    const id = addSubmission(env, "r-secret", { full_name: "Maria Secreta", cpf: "527.183.946-09" });
    const routes: [string, string][] = [
      ["GET", `/api/requests/${id}`], ["POST", `/api/requests/${id}/reanalyse`], ["POST", `/api/requests/${id}/overrides`],
      ["PATCH", `/api/requests/${id}/transactions/abc123`], ["GET", "/api/requests"],
    ];
    const spell = (p: string): string[] => [
      p, `http://x${p}`, `HTTP://x:80${p}?a=1`, p.replace("/api/", "/%61pi/"), p.replace("/api/", "/api%2f"), p.replace("/api/requests", "/api%2frequests"),
      `${p}/`, p.replace("/api/", "/api//"), p.replace("/api/requests", "/api/x/../requests"), p.replace("/api/", "/./api/"), p.replace("/api/", "/api/uploads/coverage/../../"),
      p.replace("/api/", "/%2e%2e/api/"),
    ];
    for (const [method, path] of routes) {
      for (const target of spell(path)) {
        const r = await raw(target, { ...applicant, "content-type": "application/json", "content-length": "2" }, method, "{}");
        expect([401, 403, 404, 405, 400], `${method} ${target} -> ${r.status}`).toContain(r.status);
        expect(r.body, `${method} ${target}`).not.toMatch(/Maria|Secreta|527\.183|r-secret/);
      }
    }
    // The same routes do answer the admin.
    expect((await raw(`/api/requests/${id}`, admin)).status).toBe(200);
  });
});

describe("the 307 Location", () => {
  it("uses the Host header and the proxy's scheme, not X-Forwarded-Host", async () => {
    env = await makeServer();
    const r = await get("/api/submissions/", { ...admin, host: "salvador.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" });
    expect([r.statusCode, r.headers.location]).toEqual([307, "https://salvador.example/api/submissions"]);
  });
});
