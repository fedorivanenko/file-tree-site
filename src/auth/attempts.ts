// Better Auth limits how often one address can try to log in. This limits how often anyone can
// try for one account, because an attacker can have many addresses.
import { and, eq, like, lt, sql } from "drizzle-orm";
import { rateLimit } from "../db/schema.ts";
import type { Platform } from "../platform/types.ts";
import { sha256 } from "./password.ts";

const HOUR = 60 * 60 * 1000;
const MOST_FAILURES = 50;
const YEAR = 365 * 24 * 60 * 60;
const COOKIE = "known-login";

/** The same for every email address, whether there is an account or not. */
const keyFor = async (email: string) => `login:${await sha256(email)}`;

export async function isBlocked({ db }: Platform, email: string) {
  const [found] = await db
    .select()
    .from(rateLimit)
    .where(eq(rateLimit.key, await keyFor(email)));
  return found !== undefined && found.count >= MOST_FAILURES && found.lastRequest > Date.now() - HOUR;
}

/** `lastRequest` is when the hour began, so that it ends however many try. */
export async function countFailure({ db }: Platform, email: string) {
  const [now, key] = [Date.now(), await keyFor(email)];
  await db.batch([
    db.delete(rateLimit).where(and(like(rateLimit.key, "login:%"), lt(rateLimit.lastRequest, now - HOUR))),
    db
      .insert(rateLimit)
      .values({ id: key, key, count: 1, lastRequest: now })
      .onConflictDoUpdate({ target: rateLimit.key, set: { count: sql`${rateLimit.count} + 1` } }),
  ]);
}

async function sign({ secret }: Platform, email: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${COOKIE}:${email}`));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A browser that has logged in before is not blocked, or anyone could lock people out of their own site. */
export async function isKnown(platform: Platform, request: Request, email: string) {
  const sent = new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(request.headers.get("cookie") ?? "")?.[1];
  if (!sent) return false;
  // Comparing hashes says nothing about how much of it was right.
  return (await sha256(sent)) === (await sha256(await sign(platform, email)));
}

export const knownCookie = async (platform: Platform, email: string, isSecure: boolean) =>
  `${COOKIE}=${await sign(platform, email)}; Max-Age=${YEAR}; Path=/api/auth; HttpOnly; SameSite=Lax${isSecure ? "; Secure" : ""}`;
