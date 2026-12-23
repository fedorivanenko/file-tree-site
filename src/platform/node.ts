// The host is an ordinary server: a VPS, Railway, or any machine with a disk.
// Everything is set with environment variables; .env.example lists them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "../db/schema.ts";
import { createEmbedder } from "./embedder.ts";
import { createDiskFiles } from "./files/disk.ts";
import { createS3Files } from "./files/s3.ts";
import type { Db, Files, Platform } from "./types.ts";

type Env = Record<string, string | undefined>;

export const dataDirectory = (env: Env) => path.resolve(env.DATA_DIR || "data");

/** The header that serve.ts writes the visitor's address in. */
export const ADDRESS_HEADER = "x-visitor-address";

export async function createDb(env: Env) {
  const directory = dataDirectory(env);
  const isRemote = Boolean(env.DATABASE_URL);
  if (!isRemote) mkdirSync(directory, { recursive: true });
  const client = createClient({
    url: env.DATABASE_URL || `file:${path.join(directory, "site.db")}`,
    authToken: env.DATABASE_TOKEN,
  });
  if (!isRemote) {
    // Lets the CLI read and write while the site is running.
    await client.execute("pragma journal_mode = wal");
    await client.execute("pragma busy_timeout = 5000");
  }
  return drizzle(client, { schema });
}

export function createFiles(env: Env): Files {
  if (!env.S3_BUCKET) return createDiskFiles(path.join(dataDirectory(env), "files"));
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`S3_BUCKET is set, but ${name} is not.`);
    return value;
  };
  return createS3Files({
    bucket: env.S3_BUCKET,
    endpoint: need("S3_ENDPOINT"),
    region: env.S3_REGION || "auto",
    accessKeyId: need("S3_ACCESS_KEY_ID"),
    secretAccessKey: need("S3_SECRET_ACCESS_KEY"),
  });
}

function readSecret(env: Env) {
  if (env.BETTER_AUTH_SECRET) return env.BETTER_AUTH_SECRET;
  const directory = dataDirectory(env);
  const file = path.join(directory, "secret");
  if (!existsSync(file)) {
    mkdirSync(directory, { recursive: true });
    const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    writeFileSync(file, secret, { mode: 0o600 });
  }
  return readFileSync(file, "utf8");
}

function readEmbedder({ CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token }: Env) {
  if (!account || !token) return null;
  return createEmbedder(async (model, input) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Workers AI answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return ((await response.json()) as { result: { data: number[][] } }).result;
  });
}

const MINUTE = 60_000;
const MOST_SEARCHES = 60;

function createLimit() {
  let started = 0;
  let counts = new Map<string, number>();
  return async (address: string) => {
    if (Date.now() - started > MINUTE) {
      started = Date.now();
      counts = new Map();
    }
    const count = (counts.get(address) ?? 0) + 1;
    counts.set(address, count);
    return count <= MOST_SEARCHES;
  };
}

export async function createPlatform(env: Env): Promise<Platform> {
  return {
    db: (await createDb(env)) as unknown as Db,
    files: createFiles(env),
    embedder: readEmbedder(env),
    secret: readSecret(env),
    addressHeader: ADDRESS_HEADER,
    allowSearch: createLimit(),
    after: (work) => void work.catch((error) => console.error(error)),
  };
}
