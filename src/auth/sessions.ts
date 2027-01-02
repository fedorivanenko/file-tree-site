import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { requireMcpAuth } from "@better-auth/mcp";
import { type Agent, appPlugins, canConnect, forgetUnused, resourceOf, SCOPE, whoLets } from "./apps.ts";
import { countFailure, isBlocked, isKnown, knownCookie } from "./attempts.ts";
import { hashPassword, normalizeEmail, verifyPassword } from "./password.ts";
import type { Platform } from "../platform/types.ts";
import type { Person } from "./roles.ts";
import { wrapRequest } from "./request.ts";
import * as schema from "../db/schema.ts";

const MONTH = 60 * 60 * 24 * 30;

const settings = ({ db, secret, addressHeader }: Platform, origin: string) =>
  ({
    // The site does not know its domains. It is whatever the visitor asked for.
    baseURL: origin,
    trustedOrigins: [origin],
    secret,
    database: drizzleAdapter(db, { provider: "sqlite", schema }),
    telemetry: { enabled: false },
    user: { additionalFields: { role: { type: "string", input: false } } },
    emailAndPassword: {
      enabled: true,
      // People are added with one-time links; see people.ts.
      disableSignUp: true,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    session: { expiresIn: MONTH, disableSessionRefresh: true },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: { "/sign-in/email": { window: 60, max: 5 }, "/sign-out": false },
    },
    advanced: { ipAddress: { ipAddressHeaders: [addressHeader] } },
  }) satisfies BetterAuthOptions;

const create = (platform: Platform, origin: string) => betterAuth(settings(platform, origin));

/** The same with everything that apps need to connect. Only made when that is asked for. */
const createForApps = (platform: Platform, origin: string) =>
  betterAuth({
    ...settings(platform, origin),
    disabledPaths: ["/token"],
    onAPIError: { errorURL: "/connect" },
    plugins: appPlugins(platform, origin),
  });

/** One for each domain, made when it is first needed. */
function perOrigin<T>(make: (platform: Platform, origin: string) => T) {
  const known = new WeakMap<Platform, Map<string, T>>();
  return (platform: Platform, { url }: Request): T => {
    const { origin } = new URL(url);
    let byOrigin = known.get(platform);
    if (!byOrigin) known.set(platform, (byOrigin = new Map()));
    let made = byOrigin.get(origin);
    if (!made) byOrigin.set(origin, (made = make(platform, origin)));
    return made;
  };
}
const authFor = perOrigin(create);
const appAuthFor = perOrigin(createForApps);

/** The only parts of Better Auth that are open to the outside. */
const OPEN = new Set(["POST /api/auth/sign-in/email", "POST /api/auth/sign-out"]);
const REGISTER = "POST /api/auth/oauth2/register";
const OPEN_FOR_APPS = new Set([
  "GET /.well-known/oauth-protected-resource",
  "GET /.well-known/oauth-protected-resource/mcp",
  "GET /.well-known/oauth-authorization-server/api/auth",
  "GET /api/auth/oauth2/authorize",
  "POST /api/auth/oauth2/consent",
  "POST /api/auth/oauth2/token",
  REGISTER,
]);

/**
 * Who someone wants to log in as, and the request with nothing but what was read here. Better Auth
 * also takes forms, and a login that only it can read would not count towards the limit.
 */
async function readLogin(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const { email } = (body ?? {}) as { email?: unknown };
  if (typeof email !== "string") return null;
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return { email: normalizeEmail(email), login: new Request(request.url, { method: "POST", headers, body: JSON.stringify(body) }) };
}

export async function handleAuth(platform: Platform, request: Request) {
  const { pathname, protocol } = new URL(request.url);
  if (`${request.method} ${pathname}` !== "POST /api/auth/sign-in/email") return answerAuth(platform, request);
  const read = await readLogin(request);
  if (!read) return Response.json({ message: "Log in on the website." }, { status: 400 });
  const { email, login } = read;
  if ((await isBlocked(platform, email)) && !(await isKnown(platform, request, email))) {
    return Response.json({ message: "Too many wrong passwords. Try again in an hour." }, { status: 429 });
  }
  const response = await answerAuth(platform, login);
  if (response.status === 401) await countFailure(platform, email);
  if (response.status !== 200) return response;
  const headers = new Headers(response.headers);
  headers.append("set-cookie", await knownCookie(platform, email, protocol === "https:"));
  return new Response(response.body, { status: response.status, headers });
}

/** Apps register for nobody in particular, also if a browser sends along who is logged in. */
async function withoutCookies(request: Request) {
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  return new Request(request.url, { method: request.method, headers, body: await request.text() });
}

async function answerAuth(platform: Platform, request: Request) {
  const { origin, pathname } = new URL(request.url);
  const asked = `${request.method} ${pathname}`;
  const isForApps = OPEN_FOR_APPS.has(asked) && canConnect(origin);
  if (!isForApps && !OPEN.has(asked)) return new Response("Not found", { status: 404 });
  // A login can be a step on the way to connecting an app, and then goes on to that.
  const auth = isForApps || (asked.endsWith("/sign-in/email") && canConnect(origin)) ? appAuthFor(platform, request) : authFor(platform, request);
  const response = await auth.handler(asked === REGISTER ? await withoutCookies(request) : request);
  if (asked === REGISTER && response.ok) platform.after(forgetUnused(platform));
  const target = response.headers.get("location");
  if (!target) return response;
  const headers = new Headers(response.headers);
  headers.set("location", wrapRequest(target, origin));
  return new Response(response.body, { status: response.status, headers });
}

/** Lets an app in that someone has connected, and tells any other how to ask for that. */
export async function asApp(platform: Platform, request: Request, work: (agent: Agent) => Promise<Response>) {
  const { origin } = new URL(request.url);
  if (!canConnect(origin)) return new Response("Apps can only connect with https", { status: 403 });
  const refused = { error: "This app was disconnected. Connect it again." };
  return requireMcpAuth(
    appAuthFor(platform, request),
    async (_, { sub, azp }) => {
      const person = typeof sub === "string" && typeof azp === "string" ? await whoLets(platform, sub, azp) : null;
      if (person) return work(person);
      return Response.json(refused, {
        status: 401,
        headers: {
          "www-authenticate": `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`,
        },
      });
    },
    { resource: resourceOf(origin), requiredScopes: [SCOPE] },
  )(request);
}

export async function whoIs(platform: Platform, request: Request): Promise<Person | null> {
  if (!request.headers.get("cookie")?.includes("session_token")) return null;
  const found = await authFor(platform, request).api.getSession({ headers: request.headers });
  if (!found) return null;
  const { id, name, email, role } = found.user;
  return { id, name, email, role: role as Person["role"] };
}
