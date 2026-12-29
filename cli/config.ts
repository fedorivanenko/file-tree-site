// The settings of the sites. `sites/<name>.jsonc` has what is different per site, and
// `cloudflare.config.ts` what all of them share on Cloudflare.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";

export const ROOT = path.resolve(import.meta.dirname, "..");
/** The data of the site on this computer. */
export const LOCAL_STATE = path.join(ROOT, ".wrangler/state");
const SITES = path.join(ROOT, "sites");

export const COMPATIBILITY_DATE = "2026-12-17";

/** What one site has on Cloudflare. */
export type Config = {
  name: string;
  account_id?: string;
  database_id?: string;
  bucket?: string;
  domains?: string[];
  rate_limit_id: string;
};

/** The site on this computer. Its database id is only the name of a folder in .wrangler/state. */
const LOCAL: Config = { name: "file-tree-site", database_id: "DB", bucket: "file-tree-site", rate_limit_id: "4001" };

export type HostName = "cloudflare" | "vercel" | "netlify" | "railway" | "vps";

export type Site = {
  /** Cloudflare if it is not set. */
  host?: HostName;
  /** The free address that the host gave it. */
  address?: string;
  /** On Vercel. */
  team?: string;
  /** On Netlify and Railway. */
  project_id?: string;
  /** What setup has done already, on Vercel and Railway. */
  created?: boolean;
  has_disk?: boolean;
  /** Your own server, as you would write it for ssh. */
  server?: string;
  account_id?: string;
  database_id?: string;
  /** Without one, files are kept in the database. */
  bucket?: string;
  domains?: string[];
  /** Sites in one account that have the same number share their search limit. Made from the name if it is not set. */
  rate_limit_id?: string;
};

function readJsonc<T>(file: string): T {
  const errors: ParseError[] = [];
  const value = parse(readFileSync(file, "utf8"), errors, { allowTrailingComma: true });
  // Guessing what a broken file means could change the wrong site.
  if (errors.length || !value) throw new Error(`There is a mistake in ${path.relative(ROOT, file)}. Fix it and try again.`);
  return value as T;
}

export function checkName(name: string) {
  if (!/^[a-z\d]([a-z\d-]{0,52}[a-z\d])?$/.test(name)) {
    throw new Error("The name of a site can only have small letters, numbers and dashes.");
  }
  return name;
}

const siteFile = (name: string) => path.join(SITES, `${checkName(name)}.jsonc`);

export const listSites = () =>
  existsSync(SITES)
    ? readdirSync(SITES)
        .filter((file) => file.endsWith(".jsonc"))
        .map((file) => file.slice(0, -".jsonc".length))
        .sort()
    : [];

/** The online site that this command is about. Without one it is the site on this computer. */
let current: string | null = null;

export function useSite(name: string, { isNew = false } = {}) {
  if (!isNew && !existsSync(siteFile(name))) {
    throw new Error(`There is no sites/${name}.jsonc. ${describeSites()}`);
  }
  current = checkName(name);
}

export function describeSites() {
  const names = listSites();
  return names.length ? `Your sites: ${names.join(", ")}` : "There are no sites yet. Make one with: pnpm site setup";
}

export function readSite(): Site {
  if (!current) throw new Error("No site was chosen.");
  return existsSync(siteFile(current)) ? readJsonc<Site>(siteFile(current)) : {};
}

/** Changes single values and leaves the comments in the file alone. Undefined removes a value. */
export function writeSite(changes: Partial<Site>) {
  if (!current) throw new Error("No site was chosen.");
  const file = siteFile(current);
  let text = existsSync(file) ? readFileSync(file, "utf8") : "{}\n";
  for (const [key, value] of Object.entries(changes)) {
    text = applyEdits(text, modify(text, [key], value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
  }
  mkdirSync(SITES, { recursive: true });
  writeFileSync(file, text);
}

const secretsFile = () => {
  if (!current) throw new Error("No site was chosen.");
  return path.join(SITES, `${current}.env`);
};

/** Passwords of an online site, where this computer has to know them: `sites/<name>.env`. */
export const readSecrets = (): Record<string, string> =>
  existsSync(secretsFile()) ? (parseEnv(readFileSync(secretsFile(), "utf8")) as Record<string, string>) : {};

export function writeSecrets(changes: Record<string, string>) {
  const all = Object.entries({ ...readSecrets(), ...changes });
  if (all.some(([, value]) => /["\n]/.test(value))) throw new Error("A secret can't have quotes or line breaks.");
  mkdirSync(SITES, { recursive: true });
  // The folder can be a repository of its own. These files must not get into it.
  const ignore = path.join(SITES, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*.env\n");
  writeFileSync(secretsFile(), all.map(([key, value]) => `${key}="${value}"\n`).join(""), { mode: 0o600 });
}

const numberFor = (name: string) => String(createHash("sha256").update(name).digest().readUInt32BE() + 10_000);

export const configOf = (name: string, { account_id, database_id, bucket, domains, rate_limit_id }: Site): Config => ({
  name,
  account_id,
  database_id,
  bucket,
  domains: domains?.length ? domains : undefined,
  rate_limit_id: rate_limit_id ?? numberFor(name),
});

export const readConfig = (): Config => (current ? configOf(current, readSite()) : LOCAL);

/** Writes the settings that Wrangler needs for the database and files, and returns where they are. */
export function wranglerConfig({ remote }: { remote?: boolean } = {}) {
  const { name, account_id, database_id, bucket } = readConfig();
  const directory = path.join(ROOT, current ? ".wrangler/sites" : ".wrangler/local");
  const file = path.join(directory, `${name}.json`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      name,
      account_id,
      compatibility_date: COMPATIBILITY_DATE,
      d1_databases: [{ binding: "DB", database_name: name, database_id, migrations_dir: path.relative(directory, path.join(ROOT, "migrations")), remote }],
      r2_buckets: bucket ? [{ binding: "FILES", bucket_name: bucket, remote }] : [],
    }),
  );
  return file;
}

const SECRETS = path.join(ROOT, ".dev.vars");

/** The key for local logins. Never the one that the deployed site uses. */
export function ensureLocalSecret() {
  if (!existsSync(SECRETS)) writeFileSync(SECRETS, `BETTER_AUTH_SECRET=${randomSecret()}\n`, { mode: 0o600 });
}

export const randomSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
