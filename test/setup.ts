/// <reference types="@cloudflare/workers-types" />
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import { createClient } from "@libsql/client";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { migrate as migrateD1 } from "drizzle-orm/d1/migrator";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { getPlatformProxy } from "wrangler";
import { createDatabaseFiles } from "../src/platform/files/database.ts";
import type { Db, Platform } from "../src/platform/types.ts";
import type { Person, Role } from "../src/auth/roles.ts";
import * as content from "../src/content/changes.ts";
import * as schema from "../src/db/schema.ts";

/** Counts words from a small list, which is enough to be "similar". */
const WORDS = ["music", "song", "database", "sql", "garden", "plant"];
const vector = (text: string) => {
  const found = WORDS.map((word) => Number(text.toLowerCase().includes(word)));
  return [found[0] + found[1], found[2] + found[3], found[4] + found[5], 0.01];
};

const migrationsFolder = path.join(import.meta.dirname, "../migrations");
const temporary = () => mkdtempSync(path.join(tmpdir(), "file-tree-site-"));

/** Cloudflare's database, as it runs on this computer. Each test gets its own. */
async function startD1() {
  const directory = temporary();
  const configPath = path.join(directory, "wrangler.json");
  const d1_databases = Array.from({ length: 40 }, (_, at) => ({ binding: `DB${at}`, database_name: `${at}`, database_id: `${at}` }));
  writeFileSync(configPath, JSON.stringify({ name: "test", compatibility_date: "2026-12-17", d1_databases }));
  const { env, dispose } = await getPlatformProxy<Record<string, D1Database>>({ configPath, persist: false });
  after(dispose);
  return env;
}
const d1 = process.env.TEST_DB === "d1" ? await startD1() : null;
let used = 0;

async function createDb(directory: string): Promise<Db> {
  if (d1) {
    const db = drizzleD1(d1[`DB${used++}`], { schema });
    await migrateD1(db, { migrationsFolder });
    return db as unknown as Db;
  }
  const db = drizzle(createClient({ url: `file:${directory}/test.db` }), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

export async function createPlatform() {
  const directory = temporary();
  const db = await createDb(directory);
  await db
    .insert(schema.entry)
    .values({ id: "root", path: "", url: "/", kind: "folder", source: "# Test site\n", published: true, updatedAt: 0, updatedBy: "test" });
  const work: Promise<unknown>[] = [];
  const platform: Platform = {
    db,
    files: createDatabaseFiles(db),
    embedder: { model: "words", least: 0.5, spread: 0.3, documents: async (texts) => texts.map(vector), query: async (text) => vector(text) },
    secret: "a secret that is only used in tests, 32+",
    addressHeader: "x-address",
    https: true,
    allowSearch: async () => true,
    fetchPublic: (input, init) => fetch(input, init),
    after: (promise) => void work.push(promise),
  };
  return { platform, directory, settled: () => Promise.all(work) };
}

export const person = (role: Role): Person => ({ id: role, name: role, email: `${role}@example.com`, role });

/** Creates a note, or a folder if the path ends in a slash, in a folder that is there. */
export async function create(platform: Platform, by: Person, path: string) {
  const [, folder = "", name = "", slash] = /^(.*\/)?([^/]+)(\/?)$/s.exec(path) ?? [];
  const [found] = await platform.db.select().from(schema.entry).where(eq(schema.entry.path, folder));
  return content.create(platform, by, { folder: found?.id ?? "", name, kind: slash ? "folder" : "note" });
}

/** Shows visitors what is at this path. Uploads are drafts at first. */
export async function publish(platform: Platform, path: string) {
  const all = await platform.db.select().from(schema.entry).where(eq(schema.entry.path, path));
  const item = all.find(({ deletedAt }) => deletedAt === null);
  await content.publish(platform, person("editor"), item?.id ?? "", item?.edits ?? 0);
}
