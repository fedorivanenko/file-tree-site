import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { hashPassword, verifyPassword } from "./password.ts";
import type { Platform } from "../platform/types.ts";
import type { Person } from "./roles.ts";
import * as schema from "../db/schema.ts";

const MONTH = 60 * 60 * 24 * 30;

const create = ({ db, secret, addressHeader }: Platform, origin: string) =>
  betterAuth({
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
  });

type Auth = ReturnType<typeof create>;
const known = new WeakMap<Platform, Map<string, Auth>>();

function authFor(platform: Platform, request: Request) {
  const { origin } = new URL(request.url);
  let byOrigin = known.get(platform);
  if (!byOrigin) known.set(platform, (byOrigin = new Map()));
  let auth = byOrigin.get(origin);
  if (!auth) byOrigin.set(origin, (auth = create(platform, origin)));
  return auth;
}

/** The only parts of Better Auth that are open to the outside. */
const OPEN = new Set(["/api/auth/sign-in/email", "/api/auth/sign-out"]);

export async function handleAuth(platform: Platform, request: Request) {
  const { pathname } = new URL(request.url);
  if (request.method !== "POST" || !OPEN.has(pathname)) return new Response("Not found", { status: 404 });
  return authFor(platform, request).handler(request);
}

export async function whoIs(platform: Platform, request: Request): Promise<Person | null> {
  if (!request.headers.get("cookie")?.includes("session_token")) return null;
  const found = await authFor(platform, request).api.getSession({ headers: request.headers });
  if (!found) return null;
  const { id, name, email, role } = found.user;
  return { id, name, email, role: role as Person["role"] };
}
