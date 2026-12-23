// Passwords are stretched in the browser, so that a stolen database is slow to
// guess from, while the server's part fits the few milliseconds of processor
// time that free hosting allows. The server never sees the password itself.
import { Problem } from "../db/problem.ts";

export const SHORTEST_PASSWORD = 12;
const ROUNDS = 600_000;

const encoder = new TextEncoder();
const hex = (data: ArrayBuffer) =>
  Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, "0")).join("");

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

/** Runs in the browser. What it returns is what the server treats as the password. The salt is the site's own; see people.ts. */
export async function stretch(salt: string, email: string, password: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password.normalize("NFKC")), "PBKDF2", false, [
    "deriveBits",
  ]);
  const input = encoder.encode(`${salt}:${normalizeEmail(email)}`);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: input, iterations: ROUNDS }, key, 256));
}

/** Runs on the server. A fast hash is enough: its input is already 256 stretched bits. */
export async function hashPassword(stretched: string) {
  // Never store something that skipped the browser's part.
  if (!/^[0-9a-f]{64}$/.test(stretched)) throw new Problem("Set the password on the website.");
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  return `${salt}:${await sha256(`${salt}:${stretched}`)}`;
}

export async function verifyPassword({ hash, password }: { hash: string; password: string }) {
  const [salt, expected] = hash.split(":");
  const actual = await sha256(`${salt}:${password}`);
  let difference = actual.length ^ expected.length;
  for (let at = 0; at < actual.length; at++) difference |= actual.charCodeAt(at) ^ expected.charCodeAt(at);
  return difference === 0;
}
