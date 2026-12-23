import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { applyEdits, modify, parse } from "jsonc-parser";

export const ROOT = path.resolve(import.meta.dirname, "..");
const FILE = path.join(ROOT, "wrangler.jsonc");

export type Config = {
  name: string;
  account_id?: string;
  d1_databases: { binding: string; database_name: string; database_id?: string }[];
  r2_buckets?: { binding: string; bucket_name: string }[];
  routes?: { pattern: string; custom_domain: boolean }[];
};

export const readConfig = () => parse(readFileSync(FILE, "utf8")) as Config;

/** Changes single values and leaves the comments in the file alone. */
export function writeConfig(changes: [path: (string | number)[], value: unknown][]) {
  let text = readFileSync(FILE, "utf8");
  for (const [at, value] of changes) {
    text = applyEdits(text, modify(text, at, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
  }
  writeFileSync(FILE, text);
}

const SECRETS = path.join(ROOT, ".dev.vars");

/** The key for local logins. Never the one that the deployed site uses. */
export function ensureLocalSecret() {
  if (!existsSync(SECRETS)) writeFileSync(SECRETS, `BETTER_AUTH_SECRET=${randomSecret()}\n`, { mode: 0o600 });
}

export const randomSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
