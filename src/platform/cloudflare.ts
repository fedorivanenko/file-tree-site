/// <reference types="@cloudflare/workers-types" />
import { drizzle } from "drizzle-orm/d1";
import { createEmbedder } from "./embedder.ts";
import { createDatabaseFiles } from "./files/database.ts";
import { createR2Files } from "./files/r2.ts";
import type { Db, Files, Platform } from "./types.ts";
import * as schema from "../db/schema.ts";

export type Bindings = {
  SITE_METRICS?: string;
  DB: D1Database;
  FILES?: R2Bucket;
  AI?: { run(model: string, input: object): Promise<{ data: number[][] }> };
  SEARCH_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
  BETTER_AUTH_SECRET: string;
};

export const createDb = (binding: D1Database) => drizzle(binding, { schema }) as unknown as Db;

/** Without a bucket, small files are kept in the database. They stay there if the site gets a bucket later. */
export function createFiles(db: Db, bucket?: R2Bucket): Files {
  const small = createDatabaseFiles(db);
  if (!bucket) return small;
  const files = createR2Files(bucket);
  return {
    ...files,
    get: async (key, range) => (await files.get(key, range)) ?? small.get(key, range),
    async delete(keys) {
      await files.delete(keys);
      await small.delete(keys);
    },
  };
}

export function createPlatform(env: Bindings, after: Platform["after"]): Platform {
  if (!env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET is not set. Run: pnpm site setup");
  const { AI, DB, FILES } = env;
  const db = createDb(DB);
  return {
    db,
    files: createFiles(db, FILES),
    embedder: AI ? createEmbedder((model, input) => AI.run(model, input)) : null,
    secret: env.BETTER_AUTH_SECRET,
    addressHeader: "cf-connecting-ip",
    https: true,
    metrics: env.SITE_METRICS === "1",
    allowSearch: async (key) => (await env.SEARCH_LIMIT.limit({ key })).success,
    // Workers only reach the public internet.
    fetchPublic: (input, init) => fetch(input, { ...init, redirect: "manual" }),
    after,
  };
}
