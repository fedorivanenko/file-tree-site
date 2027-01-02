// The addresses that are not pages: login, apps, search, the feed and original files.
import { asApp, handleAuth, whoIs } from "../auth/sessions.ts";
import { featuresFor, stateOf } from "../content/features.ts";
import { BASE, canonical, isFileAddress, isStatic, PAGE } from "../content/paths.ts";
import { addPiece } from "../content/uploads.ts";
import { Problem } from "../db/problem.ts";
import { serveMcp } from "../mcp/server.ts";
import type { Platform, Range } from "../platform/types.ts";
import { drawPreview, previewLines } from "./preview.ts";
import { search } from "../search/index.ts";
import { NONCE_HEADER } from "./nonce.ts";
import { findMoved, findOriginal, findRowless, loadSite, renderFeed, renderSitemap, getRevision, getSettings, searchable } from "../content/tree.ts";

const LONGEST_QUERY = 200;

/** Types that browsers may show. Anything else is downloaded. */
const SHOWN = /^(image\/|video\/|audio\/|application\/pdf$|text\/(plain|csv)$|application\/json$)/;

const LIBRARIES = "https://cdn.jsdelivr.net https://cdnjs.cloudflare.com";
/**
 * For HTML files that run. `sandbox` gives them an origin of their own, also when they are opened
 * directly, so they have no cookies and can't act as the person who looks at them. Libraries
 * come from two places that only have public packages; nothing else can be loaded or called.
 */
const LIVE = [
  "sandbox allow-scripts",
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' blob: ${LIBRARIES}`,
  `style-src 'unsafe-inline' ${LIBRARIES}`,
  `font-src data: ${LIBRARIES}`,
  `img-src data: blob: ${LIBRARIES}`,
  "media-src data: blob:",
  "worker-src blob:",
  `connect-src data: blob: ${LIBRARIES}`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

const plain = (status: number, message: string) => new Response(message, { status });

async function handleSearch(platform: Platform, request: Request, url: URL) {
  const settings = await getSettings(platform.db);
  // Only asks who it is if that makes a difference.
  const isLoggedIn = stateOf(settings, "search") === "team" && (await whoIs(platform, request)) !== null;
  if (!featuresFor(settings, isLoggedIn).search) return plain(404, "Not found");
  const query = url.searchParams.get("q")?.trim() ?? "";
  if (query.length < 2 || query.length > LONGEST_QUERY) return plain(400, `q must have 2 to ${LONGEST_QUERY} characters`);
  if (!(await platform.allowSearch(request.headers.get(platform.addressHeader) ?? "unknown"))) {
    return plain(429, "Too many searches");
  }
  try {
    const results = await search(platform, query);
    return Response.json({ results }, { headers: { "cache-control": "private, max-age=60" } });
  } catch (error) {
    console.error(error);
    return plain(502, "Search is unavailable");
  }
}

async function handleFile(platform: Platform, request: Request, url: URL) {
  const raw = canonical(url.pathname);
  const person = await whoIs(platform, request);
  const item = await findOriginal(platform.db, person ? "drafts" : "public", raw);
  if (!item) return null;
  // An address from when it was a file.
  if (item.kind === "note") return new Response(null, { status: 301, headers: { location: item.url } });
  const isLive = PAGE.test(item.path) && featuresFor(await getSettings(platform.db), person !== null).live;
  const tag = `"${item.id}-${item.version}${person ? `-${item.edits}` : ""}${isLive ? "-live" : ""}"`;
  const headers = new Headers({
    "cache-control": "private, no-cache",
    etag: tag,
    "x-content-type-options": "nosniff",
    // An SVG can hold scripts. This keeps them from running on the site's address.
    "content-security-policy": isLive ? LIVE : "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  if (request.headers.get("if-none-match")?.includes(tag)) return new Response(null, { status: 304, headers });
  const mime = item.mime ?? "";
  const shown = isLive || SHOWN.test(mime);
  headers.set(
    "content-type",
    isLive ? "text/html; charset=utf-8" : shown ? (mime === "text/plain" ? `${mime}; charset=utf-8` : mime) : "application/octet-stream",
  );
  if (!shown) headers.set("content-disposition", "attachment");
  // Chrome's PDF viewer does not work inside a sandbox, and PDFs can't reach the site.
  if (mime === "application/pdf") headers.delete("content-security-policy");
  headers.set("accept-ranges", "bytes");
  const range = readRange(request.headers, item.size, tag);
  if (range === "impossible") {
    headers.set("content-range", `bytes */${item.size}`);
    return new Response(null, { status: 416, headers });
  }
  const data = await platform.files.get(item.id, range ?? undefined);
  if (!data) return null;
  if (!range) {
    headers.set("content-length", String(item.size));
    return new Response(data, { headers });
  }
  headers.set("content-length", String(range.last - range.first + 1));
  headers.set("content-range", `bytes ${range.first}-${range.last}/${item.size}`);
  return new Response(data, { status: 206, headers });
}

/** The part that was asked for. Safari plays no video without this, and nobody could skip ahead. */
export function readRange(headers: Headers, size: number, tag: string): Range | "impossible" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(headers.get("range") ?? "");
  // Several ranges at once are allowed to get the whole file as an answer.
  if (!match || (!match[1] && !match[2])) return null;
  const condition = headers.get("if-range");
  if (condition && condition !== tag) return null;
  const [from, to] = [match[1], match[2]].map((text) => (text ? Number(text) : null));
  // "-500" means the last 500 bytes.
  const first = from ?? Math.max(0, size - (to as number));
  const last = from === null || to === null ? size - 1 : Math.min(to, size - 1);
  return first > last || first >= size ? "impossible" : { first, last };
}

/** Only what visitors can see, also for people who are logged in. */
async function handlePreview(platform: Platform, url: string) {
  const lines = previewLines(await loadSite(platform.db, "public"), url);
  if (!lines) return plain(404, "Not found");
  return new Response(await drawPreview(lines), { headers: { "content-type": "image/png", "cache-control": "public, max-age=3600" } });
}

/** Takes one piece of a large file and answers with its tag. */
async function handlePiece(platform: Platform, request: Request, url: URL) {
  const person = await whoIs(platform, request);
  if (!person) return plain(401, "You are not logged in any more. Log in on another tab, then try again.");
  const [, , , id, number] = url.pathname.split("/");
  // Checked before reading, so that nobody can fill the memory.
  if (!(Number(request.headers.get("content-length")) <= platform.files.part)) return plain(413, "The piece is too large");
  try {
    return plain(200, await addPiece(platform, person, id, Number(number), await request.arrayBuffer()));
  } catch (error) {
    if (error instanceof Problem) return plain(400, error.message);
    console.error(error);
    return plain(502, "The file storage did not answer. Try again.");
  }
}

/** Browsers say where a request comes from. Only the site's own pages may change things. */
function isForeign(request: Request, { origin }: URL) {
  if (request.method === "GET" || request.method === "HEAD") return false;
  return request.headers.get("origin") !== origin;
}

/** What apps call from their own servers. A cookie does nothing here, so other pages gain nothing from it. */
const FOR_APPS = new Set(["/mcp", "/api/auth/oauth2/token", "/api/auth/oauth2/register"]);

/** Answers a request, or returns null if a page should. */
async function answer(platform: Platform, request: Request, url: URL): Promise<Response | null> {
  if (!FOR_APPS.has(url.pathname) && isForeign(request, url)) return plain(403, "Forbidden");
  if (url.pathname === "/mcp") return asApp(platform, request, (person) => serveMcp(platform, person, request));
  if (/^\/(api\/auth|\.well-known\/oauth-[a-z-]+)(\/|$)/.test(url.pathname)) return handleAuth(platform, request);
  if (request.method === "PUT" && url.pathname.startsWith("/api/upload/")) return handlePiece(platform, request, url);
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (url.pathname === "/api/search") return handleSearch(platform, request, url);
  if (isStatic && url.pathname === "/site.json") return Response.json((await loadSite(platform.db, "public")).nodes.map(searchable));
  if (url.pathname === "/feed.xml") {
    return new Response(renderFeed(await loadSite(platform.db, "public"), url.origin + BASE), {
      headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" },
    });
  }
  if (url.pathname === "/sitemap.xml") {
    return new Response(await renderSitemap(platform.db, url.origin + BASE), {
      headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" },
    });
  }
  if (url.pathname === "/robots.txt") return plain(200, `User-agent: *\nAllow: /\n\nSitemap: ${url.origin}/sitemap.xml\n`);
  const preview = /^\/api\/preview(\/.+)?\.png$/.exec(url.pathname);
  if (preview) return handlePreview(platform, canonical(`${preview[1] ?? ""}/`));
  if (isFileAddress(url.pathname)) return handleFile(platform, request, url);
  const at = canonical(url.pathname);
  if (await findMoved(platform.db, "drafts", at)) {
    // Whether something hidden has moved is nobody else's business.
    const next = await findMoved(platform.db, (await whoIs(platform, request)) ? "drafts" : "public", at);
    if (next) return new Response(null, { status: 301, headers: { location: next + url.search } });
  }
  const original = await findRowless(platform.db, at);
  // Editors have a row for every file.
  if (!original || (await whoIs(platform, request))) return null;
  return new Response(null, { status: 302, headers: { location: original } });
}

/** For what comes without a login, and for people who have one: a note or a small file. In bytes. */
const LARGEST_BODY = { anyone: 100_000, app: 4_000_000, person: 8_000_000 };

/**
 * The request with a body that is known to be small enough, or null. Without this, anyone could
 * fill the memory, because a body is read before a server function asks who sent it.
 */
async function withSmallBody(platform: Platform, request: Request, { pathname }: URL): Promise<Request | null> {
  // Pieces of uploads have a limit of their own; see handlePiece.
  if (!request.body || pathname.startsWith("/api/upload/")) return request;
  const header = request.headers.get("content-length");
  const size = header === null ? Number.POSITIVE_INFINITY : Number(header);
  let largest = pathname === "/mcp" ? LARGEST_BODY.app : LARGEST_BODY.anyone;
  // Only asks who it is if that makes a difference.
  if (!(size <= largest) && pathname.startsWith("/_serverFn/") && (await whoIs(platform, request))) largest = LARGEST_BODY.person;
  if (size <= largest) return request;
  if (header !== null) return null;
  // Its size is not known before it ends.
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  for (const reader = request.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > largest) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Request(request.url, { method: request.method, headers: request.headers, body: new Blob(chunks) });
}

const isLocal = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
const YEAR = 365 * 24 * 60 * 60;

/** Pages that are asked for without https are asked for again with it. Anything else has already been sent in the open. */
function toHttps(request: Request, url: URL) {
  if (request.method !== "GET" && request.method !== "HEAD") return plain(403, "Use https");
  const location = new URL(url);
  location.protocol = "https:";
  return new Response(null, { status: 308, headers: { location: location.href } });
}

/** Only scripts with the secret of this one answer run, so that a mistake in how texts are shown can't start one. */
const policyFor = (nonce: string) =>
  [
    // Vite adds scripts of its own during development.
    ...(import.meta.env?.DEV ? [] : [`script-src 'self' 'nonce-${nonce}'`]),
    "frame-ancestors 'none'",
    "frame-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join("; ");

const newNonce = () => crypto.randomUUID().replaceAll("-", "");

type RenderPage = (request: Request) => Promise<Response>;

/** Tells the page its nonce; see router.tsx. What the visitor sent in its place is dropped. */
function withNonce(request: Request, nonce: string) {
  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  const { method, body, signal } = request;
  return new Request(request.url, { method, headers, signal, ...(body && { body, duplex: "half" }) } as RequestInit);
}

const MOST_PAGES = 100;
/** In characters, all pages together. Anyone can ask for many addresses, and a large site has large pages. */
const MOST_KEPT = 10_000_000;
type Page = { type: string; html: string; nonce: string };
const rendered = new WeakMap<Platform, { revision: string; pages: Map<string, Page>; size: number }>();

/**
 * Pages without a login are the same for everyone until something is saved, so
 * each is rendered once. Rendering is most of the work of a request, and free
 * hosting allows little of it.
 */
async function reusePage(platform: Platform, request: Request, renderPage: RenderPage, nonce: string) {
  if (request.method !== "GET" || request.headers.has("cookie")) return renderPage(withNonce(request, nonce));
  const { origin, pathname, search } = new URL(request.url);
  if (pathname.startsWith("/_serverFn/")) return renderPage(withNonce(request, nonce));
  const revision = await getRevision(platform.db);
  let store = rendered.get(platform);
  if (store?.revision !== revision) rendered.set(platform, (store = { revision, pages: new Map(), size: 0 }));
  const { pages } = store;
  const key = origin + pathname + search;
  let page = pages.get(key);
  if (!page) {
    const response = await renderPage(withNonce(request, nonce));
    const type = response.headers.get("content-type") ?? "";
    if (response.status !== 200 || !type.startsWith("text/html")) return response;
    page = { type, html: await response.text(), nonce };
    // Another request can have been faster.
    if (page.html.length <= MOST_KEPT && !pages.has(key)) {
      for (const [old, { html }] of pages) {
        if (pages.size < MOST_PAGES && store.size + page.html.length <= MOST_KEPT) break;
        pages.delete(old);
        store.size -= html.length;
      }
      pages.set(key, page);
      store.size += page.html.length;
    }
  }
  // Every answer has its own nonce, also when the page is not new.
  return new Response(page.html.replaceAll(page.nonce, nonce), { headers: { "content-type": page.type } });
}

/** Free addresses of the hosts. Only a real domain should appear in search engines. */
const TEMPORARY = /\.(workers\.dev|vercel\.app|netlify\.app|up\.railway\.app)$/;

export async function handle(platform: Platform, request: Request, renderPage: RenderPage) {
  const requestId = crypto.randomUUID();
  const start = performance.now();
  try {
    const response = await respond(platform, request, renderPage);
    const headers = new Headers(response.headers);
    headers.set("x-request-id", requestId);
    if (platform.metrics) {
      const ms = Math.round(performance.now() - start);
      headers.set("server-timing", "app;dur=" + ms);
      console.info(JSON.stringify({ event: "request", requestId, method: request.method, status: response.status, ms }));
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error(JSON.stringify({ event: "request_failed", requestId, kind: error instanceof Error ? error.name : "unknown" }));
    throw error;
  }
}
async function respond(platform: Platform, request: Request, renderPage: RenderPage) {
  const url = new URL(request.url);
  const isPublic = platform.https && !isLocal(url.hostname);
  if (isPublic && url.protocol === "http:") return toHttps(request, url);
  const nonce = newNonce();
  const small = await withSmallBody(platform, request, url);
  const response = small ? ((await answer(platform, small, url)) ?? (await reusePage(platform, small, renderPage, nonce))) : plain(413, "This is too large");
  const headers = new Headers(response.headers);
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("x-content-type-options", "nosniff");
  if (!headers.has("content-security-policy")) {
    headers.set("content-security-policy", policyFor(nonce));
  }
  if (!headers.has("cache-control")) headers.set("cache-control", "private, no-cache");
  if (isPublic) headers.set("strict-transport-security", `max-age=${YEAR}`);
  if (TEMPORARY.test(url.hostname)) headers.set("x-robots-tag", "noindex");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
