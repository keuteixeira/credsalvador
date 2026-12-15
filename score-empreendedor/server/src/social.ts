// Public data about the business's online presence, through Apify actors (port of backend/social.py):
//
// - Instagram (apify/instagram-scraper, resultsType "details"): followers, posts, business account,
//   and the latest 12 posts with dates, likes and comments. Feeds D2.
// - Google Maps (compass/crawler-google-places): the place behind a "loja física" link, or a search by
//   the business's name in Salvador. Evidence for D1, shown to the analyst.
//
// Only public profile data is read, for the profile the applicant gave as their business's. Results are
// cached for a week (each call is billed by Apify). APIFY_TOKEN comes from the environment; without it
// nothing is fetched and the factors stay with the analyst. In demo mode (CNPJ_FIXTURES / CNPJ_OFFLINE)
// the fictional handles in demo/social_fixtures.json are served first.
//
// Not matched: Python's datetime.fromisoformat also reads basic-format and offset-less timestamps (the
// latter crash its own "now - date" later); here such a post is skipped. Apify sends "...Z".

import { existsSync, readFileSync } from "node:fs";
import { isFresh, type Cache } from "./cache.ts";
import { pyRound } from "./analysis/numbers.ts";
import { pyStrip } from "./statements/model.ts";
import { get, has, isObj, pyFloatStr, pyIsoUtc, pyStamp, pyStr, truthy, type Obj } from "./py.ts";
import * as C from "./score/config.ts";

const APIFY_URL = "https://api.apify.com/v2/acts/{actor}/run-sync-get-dataset-items";
const FIXTURES = new URL("./demo/social_fixtures.json", import.meta.url);
const NOT_PROFILES = new Set(["p", "reel", "reels", "stories", "explore", "accounts", "tv"]);
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const DAY_US = 86_400_000_000;
const ACTOR_TIMEOUT_MS = 180_000;
const instagramActor = () => process.env.APIFY_INSTAGRAM_ACTOR ?? "apify~instagram-scraper";
const placesActor = () => process.env.APIFY_PLACES_ACTOR ?? "compass~crawler-google-places";

/** No token, the actor failed, or the profile/place doesn't exist. */
export class SocialUnavailable extends Error {}

export const token = (): string => process.env.APIFY_TOKEN ?? "";
export const available = (): boolean => token() !== "" && process.env.SOCIAL_DISABLED !== "1";
const demo = () => process.env.CNPJ_FIXTURES === "1" || process.env.CNPJ_OFFLINE === "1";

function fixture(kind: string, key: string, now: Date): Obj | null {
  if (!demo() || !existsSync(FIXTURES)) return null;
  const all = JSON.parse(readFileSync(FIXTURES, "utf8")) as Obj;
  const group = get(all, kind);
  const item = has(group ?? {}, key) ? (group as Obj)[key] : undefined;
  if (!truthy(item) || !isObj(item)) return null;
  if (kind === "instagram") {
    // Post dates are kept relative to today, so the demo's "posts in the last 4 weeks" holds.
    item.latestPosts = (Array.isArray(item.latestPosts) ? item.latestPosts : []).map((p) =>
      isObj(p) && "daysAgo" in p ? { ...p, timestamp: pyIsoUtc(new Date(now.getTime() - (p.daysAgo as number) * 86_400_000)) } : p);
  }
  return item;
}

// ---- Instagram ---------------------------------------------------------------------------------

/** urlparse(url)'s netloc and path, as Python 3.12 splits them (no validation, no lower-casing). */
function urlparse(text: string): { netloc: string; path: string } {
  let url = text.replace(/^[\x00-\x20]+/, "").replace(/[\t\r\n]/g, "");
  let scheme = "";
  const i = url.indexOf(":");
  if (i > 0 && /^[A-Za-z]/.test(url) && /^[A-Za-z0-9+.-]*$/.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase();
    url = url.slice(i + 1);
  }
  let netloc = "";
  if (url.startsWith("//")) {
    const end = url.slice(2).search(/[/?#]/);
    netloc = end < 0 ? url.slice(2) : url.slice(2, 2 + end);
    url = end < 0 ? "" : url.slice(2 + end);
  }
  url = url.split("#")[0]!.split("?")[0]!;
  if (USES_PARAMS.has(scheme)) { // ";params" on the last segment are not part of the path
    const semi = url.indexOf(";", url.lastIndexOf("/") + 1);
    if (semi >= 0) url = url.slice(0, semi);
  }
  return { netloc, path: url };
}
const USES_PARAMS = new Set(["", "ftp", "hdl", "prospero", "http", "imap", "https", "shttp", "rtsp", "rtspu", "sip", "sips", "mms", "sftp", "tel"]);

/** "https://instagram.com/sabor.da.gracinha/?hl=pt" or "@sabor.da.gracinha" → "sabor.da.gracinha". */
export function instagramHandle(text: string | null | undefined): string | null {
  let s = pyStrip(text || "");
  if (!s) return null;
  if (s.includes("instagram.com") || s.startsWith("http")) {
    const url = urlparse(s.includes("://") ? s : `https://${s}`);
    if (!url.netloc.includes("instagram.com")) return null;
    const parts = url.path.split("/").filter(Boolean);
    s = parts.length && !NOT_PROFILES.has(parts[0]!) ? parts[0]! : "";
  }
  s = pyStrip(s.replace(/^@+/, "")).toLowerCase();
  return HANDLE.test(s) ? s : null;
}

/** The fields D2 and the screens use, from one actor item. Activity counts leave pinned posts out (they can be years old and sit at the top). */
export function summariseInstagram(item: Obj, now: Date = new Date()): Obj {
  const posts: { post: Obj; us: number }[] = [];
  for (const p of Array.isArray(item.latestPosts) ? item.latestPosts : []) {
    const ts = pyStamp(pyStr(get(p, "timestamp")).replaceAll("Z", "+00:00"));
    if (!ts) continue;
    const likes = get(p, "likesCount");
    posts.push({
      us: ts.us,
      post: {
        date: ts.iso,
        likes: (truthy(likes) ? (likes as number) : 0) >= 0 ? (likes ?? null) : null,
        comments: get(p, "commentsCount") ?? null,
        pinned: truthy(get(p, "isPinned")),
        type: get(p, "type") ?? null,
        url: get(p, "url") ?? null,
      },
    });
  }
  // sorted(..., key=date string, reverse=True): the ISO strings, not the instants
  const recent = posts.filter((p) => !p.post.pinned).sort((a, b) => (a.post.date! < b.post.date! ? 1 : a.post.date! > b.post.date! ? -1 : 0));
  const nowUs = now.getTime() * 1000;
  const last28 = recent.filter((p) => nowUs - p.us <= 28 * DAY_US);
  const followers = item.followersCount ?? null;
  const num = (x: unknown) => (truthy(x) ? (x as number) : 0);
  const interactions = recent.slice(0, 10).filter((p) => p.post.likes !== null).map((p) => num(p.post.likes) + num(p.post.comments));
  const engagement = interactions.length && truthy(followers)
    ? pyRound((100 * interactions.reduce((a, b) => a + b, 0)) / interactions.length / (followers as number), 2)
    : null;
  return {
    handle: item.username ?? null,
    url: truthy(item.url) ? item.url : `https://www.instagram.com/${pyStr(item.username)}/`,
    full_name: item.fullName ?? null,
    followers,
    posts_count: item.postsCount ?? null,
    private: truthy(item.private),
    business_account: truthy(item.isBusinessAccount),
    category: item.businessCategoryName ?? null,
    verified: truthy(item.verified),
    posts: recent.slice(0, 12).map((p) => p.post),
    last_post: recent.length ? recent[0]!.post.date : null,
    posts_last_28_days: last28.length,
    engagement_pct: engagement,
  };
}

/** httpx's Response.raise_for_status() message, which the analyst sees in the flags. */
function statusError(resp: Response): string {
  const kind = ({ 1: "Informational response", 3: "Redirect response", 4: "Client error", 5: "Server error" } as Record<number, string>)[Math.floor(resp.status / 100)];
  const location = resp.status >= 300 && resp.status < 400 && resp.headers.get("location") ? `\nRedirect location: '${resp.headers.get("location")}'` : "";
  return `${kind} '${resp.status} ${resp.statusText}' for url '${resp.url}'${location}\n` +
    `For more information check: https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/${resp.status}`;
}

async function run(actor: string, payload: Obj, timeoutMs: number): Promise<unknown> {
  if (!available()) throw new SocialUnavailable("Sem APIFY_TOKEN.");
  try {
    const resp = await fetch(APIFY_URL.replace("{actor}", actor), {
      method: "POST",
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await resp.text();
    if (resp.status < 200 || resp.status >= 300) throw new SocialUnavailable(statusError(resp));
    return JSON.parse(body);
  } catch (e) {
    throw e instanceof SocialUnavailable ? e : new SocialUnavailable(e instanceof Error ? e.message : String(e));
  }
}

export interface CacheOptions { cache?: Cache<Obj>; refresh?: boolean; now?: Date }

async function cached(key: string, fetchData: () => Promise<Obj>, { cache, refresh = false, now = new Date() }: CacheOptions): Promise<Obj> {
  if (cache && !refresh) {
    const row = await cache.get(key);
    if (row && isFresh(row.fetchedAt, now)) return { ...row.data, consultado_em: row.fetchedAt };
  }
  const data = await fetchData();
  const stamp = pyIsoUtc(now);
  await cache?.put(key, stamp, data);
  return { ...data, consultado_em: stamp };
}

/** Only what is already known (no call): the submit-time score must not wait for Apify. */
export async function cachedInstagram(handle: string, { cache, now = new Date() }: CacheOptions = {}): Promise<Obj | null> {
  const found = fixture("instagram", handle, now);
  if (found) return summariseInstagram(found, now);
  return (await cache?.get(`instagram:${handle}`))?.data ?? null;
}

/** Profile summary for a handle. Throws SocialUnavailable (no token, not found, actor error). */
export async function instagram(handle: string, opts: CacheOptions = {}): Promise<Obj> {
  const now = opts.now ?? new Date();
  const found = fixture("instagram", handle, now);
  if (found) return { ...summariseInstagram(found, now), fonte: "demo" };
  return cached(`instagram:${handle}`, async () => {
    const items = await run(instagramActor(), {
      directUrls: [`https://www.instagram.com/${handle}/`],
      resultsType: "details",
      resultsLimit: 1,
    }, ACTOR_TIMEOUT_MS);
    const item = (Array.isArray(items) ? items : []).find((i) => truthy(get(i, "username")) && !truthy(get(i, "error")));
    if (!item) throw new SocialUnavailable("Perfil não encontrado.");
    return { ...summariseInstagram(item as Obj, now), fonte: "apify" };
  }, { ...opts, now });
}

// ---- Google Maps -------------------------------------------------------------------------------

/** maps.app.goo.gl / goo.gl short links → the full Google Maps URL the actor accepts. */
async function resolveMapsLink(link: string): Promise<string | null> {
  let url = pyStrip(link);
  if (!url.startsWith("http")) url = `https://${url}`;
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase(); // the host proper: not userinfo, port or a lookalike like goo.gl.evil.com
  } catch { /* not a URL: nothing to fetch */ }
  if (host === "goo.gl" || host.endsWith(".goo.gl")) {
    try {
      const resp = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15_000) });
      url = resp.url;
      await resp.body?.cancel();
    } catch {
      return null;
    }
  }
  return urlparse(url).netloc.includes("google.") && url.includes("/maps") ? url : null;
}

export function summarisePlace(item: Obj): Obj {
  return {
    name: item.title ?? null,
    category: item.categoryName ?? null,
    address: item.address ?? null,
    neighborhood: item.neighborhood ?? null,
    city: item.city ?? null,
    rating: item.totalScore ?? null,
    reviews: item.reviewsCount ?? null,
    permanently_closed: truthy(item.permanentlyClosed),
    temporarily_closed: truthy(item.temporarilyClosed),
    website: truthy(item.website) ? item.website : null,
    url: item.url ?? null,
  };
}

/** A Google Maps place from the applicant's link, or a search by name in Salvador. */
export async function place(by: { link?: string | null; query?: string | null }, opts: CacheOptions = {}): Promise<Obj> {
  const { link, query } = by;
  const keyPart = link || query || "";
  const how = link ? "link" : "busca";
  const found = fixture("places", keyPart, opts.now ?? new Date());
  if (found) return { ...summarisePlace(found), fonte: "demo", como: how };
  return cached(`place:${how}:${pyStrip(keyPart).toLowerCase()}`, async () => {
    let payload: Obj = { maxCrawledPlacesPerSearch: 1, language: "pt-BR", skipClosedPlaces: false, scrapePlaceDetailPage: false };
    if (link) {
      const full = await resolveMapsLink(link);
      if (!full) throw new SocialUnavailable("O link não é do Google Maps.");
      payload.startUrls = [{ url: full }];
    } else if (query) {
      payload = { ...payload, searchStringsArray: [query], locationQuery: "Salvador, Bahia, Brasil" };
    } else {
      throw new SocialUnavailable("Nada para buscar.");
    }
    const items = await run(placesActor(), payload, ACTOR_TIMEOUT_MS);
    if (!Array.isArray(items) || !items.length || !truthy(get(items[0], "title"))) throw new SocialUnavailable("Lugar não encontrado.");
    return { ...summarisePlace(items[0] as Obj), fonte: "apify", como: how };
  }, opts);
}

// ---- what the analysis job does with them (backend/analysis/job.py: gather_social, social_flags) ----

/** Public Instagram and Google Maps data for D1/D2. `fetch: false` uses only the cache (the submit-time score must not wait for Apify). */
export async function gatherSocial(answers: Obj, cnpjData: Obj | null | undefined, { fetch: doFetch = true, ...opts }: CacheOptions & { fetch?: boolean } = {}) {
  const out: { instagram: Obj | null; instagram_error: string | null; place: Obj | null; place_error: string | null } =
    { instagram: null, instagram_error: null, place: null, place_error: null };
  const ticked = (c: string) => (Array.isArray(answers.sales_channels) ? answers.sales_channels.includes(c) : typeof answers.sales_channels === "string" && answers.sales_channels.includes(c));
  const handle = ticked("instagram") ? instagramHandle(pyStr(answers.sales_instagram_where || "")) : null;
  if (handle) {
    if (doFetch) {
      try {
        out.instagram = await instagram(handle, opts);
      } catch (e) {
        if (!(e instanceof SocialUnavailable)) throw e;
        out.instagram_error = e.message;
      }
    } else {
      out.instagram = await cachedInstagram(handle, opts);
    }
  }
  if (doFetch && ticked("loja_fisica")) {
    const link = pyStrip(truthy(answers.sales_loja_fisica_where) ? pyStr(answers.sales_loja_fisica_where) : "");
    const name = truthy(get(cnpjData, "nome_fantasia")) ? pyStr(get(cnpjData, "nome_fantasia")) : "";
    try {
      if (link.includes("goo.gl") || link.includes("google.")) out.place = await place({ link }, opts);
      else if (name) out.place = await place({ query: name }, opts);
    } catch (e) {
      if (!(e instanceof SocialUnavailable)) throw e;
      out.place_error = e.message;
    }
  }
  return out;
}

export function socialFlags(social: Obj, now: Date = new Date()): string[] {
  const flags: string[] = [];
  const ig = social.instagram;
  if (truthy(ig) && isObj(ig)) {
    if (truthy(ig.private)) flags.push("Instagram privado: não dá para ver a atividade.");
    const last = ig.last_post;
    const stamp = truthy(last) ? pyStamp(String(last)) : null;
    if (stamp && Math.floor((now.getTime() * 1000 - stamp.us) / DAY_US) > 60) flags.push("Instagram sem posts há mais de 60 dias.");
    const eng = ig.engagement_pct;
    if (eng != null && (eng as number) < C.D2_LOW_ENGAGEMENT_PCT && (truthy(ig.followers) ? (ig.followers as number) : 0) > C.D2_LOW_ENGAGEMENT_MIN_FOLLOWERS) {
      flags.push(`Instagram com engajamento baixo (${typeof eng === "number" ? pyFloatStr(eng) : pyStr(eng)}%) para o número de seguidores: conferir se os seguidores são reais.`);
    }
  } else if (truthy(social.instagram_error)) {
    const why = !available() ? "consulta automática desligada" : pyStr(social.instagram_error);
    flags.push(`Instagram não consultado (${why}): o analista avalia o D2.`);
  }
  const p = social.place;
  if (isObj(p) && truthy(p.permanently_closed)) flags.push("O Google Maps marca o local como fechado definitivamente.");
  return flags;
}
