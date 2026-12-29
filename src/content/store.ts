// The only way to write to the tree. Everything that every write has to remember is here.
import { isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Problem } from "../db/problem.ts";
import { entry, setting } from "../db/schema.ts";
import type { Db } from "../platform/types.ts";
import { kindOf, urlOf } from "./paths.ts";

/** What is not in the trash. */
export const isLive = isNull(entry.deletedAt);

/** Every server reads the tree again once this number has changed; see `snapshot` in tree.ts. */
const bump = (db: Db, key: string) =>
  db
    .insert(setting)
    .values({ key, value: "1" })
    .onConflictDoUpdate({ target: setting.key, set: { value: sql`${setting.value} + 1` } });

const isTaken = (error: unknown): boolean => error instanceof Error && (/UNIQUE|constraint/i.test(error.message) || isTaken(error.cause));

type Written = { id: string }[];

/**
 * Runs statements together or not at all. Returns the rows of those that end in
 * `returning`. `taken` explains the one failure that people can cause.
 */
export async function write(
  db: Db,
  queries: BatchItem<"sqlite">[],
  taken = "This address is already taken.",
  scope: "revision" | "draftRevision" = "revision",
): Promise<Written[]> {
  try {
    return ((await db.batch([bump(db, scope), ...queries])) as Written[]).slice(1);
  } catch (error) {
    throw isTaken(error) ? new Problem(taken, "conflict") : error;
  }
}

export const sizeOf = (source: string) => new TextEncoder().encode(source).length;

const LARGEST_NOTE = 1_000_000;

export function mustFit(source: string) {
  if (sizeOf(source) > LARGEST_NOTE) throw new Problem("This text is too long. Split it into two notes.", "limit");
  return source;
}

/** A row as it starts out, as a draft. */
export const newEntry = (by: string, path: string, source: string) => ({
  id: crypto.randomUUID(),
  path,
  url: urlOf(path),
  kind: kindOf(path),
  source: mustFit(source),
  published: false,
  size: sizeOf(source),
  updatedAt: Date.now(),
  updatedBy: by,
});

export const newRevision = (by: string, entryId: string, version: number, source: string) => ({ entryId, version, source, savedAt: Date.now(), savedBy: by });
