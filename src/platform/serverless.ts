// The host runs the site only while someone asks for something, and has no disk: Vercel and
// Netlify. The database is somewhere else, and has the files too unless there is an S3 bucket.
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { drizzle } from "drizzle-orm/libsql/web";
import * as schema from "../db/schema.ts";
import { createBlockFiles } from "./files/blocks.ts";
import { createDatabaseFiles } from "./files/database.ts";
import { ADDRESS_HEADER, createLimit, type Env, readEmbedder, readS3 } from "./shared.ts";
import type { Db, Files, Platform } from "./types.ts";

export type Host = "vercel" | "netlify";

/** Netlify cuts answers off at 20 MB. */
const LARGEST = { vercel: { database: 50_000_000, s3: 2_000_000_000 }, netlify: { database: 19_000_000, s3: 19_000_000 } };

export function createDb(env: Env): Db {
  const url = env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Run: pnpm site setup");
  return drizzle({ connection: { url, authToken: env.DATABASE_TOKEN }, schema }) as unknown as Db;
}

export function createFiles(db: Db, env: Env, host: Host): Files {
  const s3 = readS3(env);
  return s3 ? createBlockFiles(s3, LARGEST[host].s3, 4_000_000) : createBlockFiles(createDatabaseFiles(db), LARGEST[host].database);
}

export function createPlatform(env: Env, host: Host, after: Platform["after"]): Platform {
  if (!env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set. Run: pnpm site setup");
  const db = createDb(env);
  return {
    db,
    files: createFiles(db, env, host),
    embedder: readEmbedder(env),
    secret: env.BETTER_AUTH_SECRET,
    addressHeader: ADDRESS_HEADER,
    https: true,
    // Each copy that the host starts counts for itself, so this is only a rough limit.
    metrics: env.SITE_METRICS === "1",
    allowSearch: createLimit(),
    fetchPublic: fetchClientMetadataResource,
    after,
  };
}
