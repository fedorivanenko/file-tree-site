// The host is an ordinary server: a VPS, Railway, or any machine with a disk.
// Everything is set with environment variables; .env.example lists them.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "../db/schema.ts";
import { createDiskFiles } from "./files/disk.ts";
import { ADDRESS_HEADER, createLimit, type Env, readEmbedder, readS3 } from "./shared.ts";
import type { Db, Files, Platform } from "./types.ts";

export const dataDirectory = (env: Env) => path.resolve(env.DATA_DIR || "data");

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

export const createFiles = (env: Env): Files => readS3(env) ?? createDiskFiles(path.join(dataDirectory(env), "files"));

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

export async function createPlatform(env: Env): Promise<Platform> {
  return {
    db: (await createDb(env)) as unknown as Db,
    files: createFiles(env),
    embedder: readEmbedder(env),
    secret: readSecret(env),
    addressHeader: ADDRESS_HEADER,
    // The proxy has the certificate. Without one the site may be on a network of its own.
    https: env.TRUST_PROXY === "1",
    metrics: env.SITE_METRICS === "1",
    allowSearch: createLimit(),
    fetchPublic: fetchClientMetadataResource,
    after: (work) => void work.catch((error) => console.error(error)),
  };
}
