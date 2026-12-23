// Every change to the tree. Each one checks what the person's role allows.
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { checkPath, kindOf, nameOf, parentOf, urlOf } from "./paths.ts";
import type { Db, Platform } from "../platform/types.ts";
import { Problem } from "../db/problem.ts";
import { canChange, canManage, canPublish, type Person } from "../auth/roles.ts";
import { entry, passage, revision } from "../db/schema.ts";
import { readSource } from "./source.ts";
import { type Entry, snapshot } from "./tree.ts";
import { bump } from "../db/settings.ts";

const LARGEST_NOTE = 500_000;

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** Entries at or below a path. */
const within = (path: string) =>
  path.endsWith("/") ? sql`substr(${entry.path}, 1, ${path.length}) = ${path}` : eq(entry.path, path);

const isTaken = (error: unknown): boolean =>
  error instanceof Error && (/UNIQUE|constraint/i.test(error.message) || isTaken(error.cause));

/** Runs statements together, and explains the one failure that people can cause. */
export async function write(db: Db, queries: Parameters<Db["batch"]>[0], taken: string) {
  try {
    await db.batch([...queries, bump(db)] as unknown as typeof queries);
  } catch (error) {
    throw isTaken(error) ? new Problem(taken) : error;
  }
}

async function find(db: Db, id: string) {
  const [item] = await db.select().from(entry).where(and(eq(entry.id, id), isNull(entry.deletedAt)));
  if (!item) throw new Problem("This no longer exists. Reload the page.");
  return item;
}

export function mustChange(person: Person, item: Entry) {
  if (!canChange(person.role, item)) throw new Problem("Writers can only change drafts. Ask an editor.");
}

/** Moving or deleting a folder affects everything in it. */
async function mustChangeAll(db: Db, person: Person, item: Entry) {
  mustChange(person, item);
  if (item.path === "") throw new Problem("The top of the site can't be moved, hidden or deleted.");
  const all = await db.select().from(entry).where(and(within(item.path), isNull(entry.deletedAt)));
  for (const each of all) mustChange(person, each);
  return all;
}

function checkSource(path: string, source: string) {
  if (byteLength(source) > LARGEST_NOTE) throw new Problem("A note can have at most 500 kB of text.");
  if (!path.endsWith(".txt")) readSource(source);
}

export async function mustHaveParent(db: Db, path: string) {
  const { entries } = await snapshot(db);
  const parent = parentOf(path);
  if (!entries.some((item) => item.path === parent)) throw new Problem(`There is no folder ${parent}`);
}

export const newEntry = (person: Person, path: string, source: string) => ({
  id: crypto.randomUUID(),
  path,
  url: urlOf(path),
  kind: kindOf(path),
  source,
  published: false,
  size: byteLength(source),
  updatedAt: Date.now(),
  updatedBy: person.name,
});

const newRevision = (person: Person, entryId: string, version: number, source: string) => ({
  entryId,
  version,
  source,
  savedAt: Date.now(),
  savedBy: person.name,
});

/** New notes and folders start as drafts. A path that ends in / is a folder. */
export async function create({ db }: Platform, person: Person, path: string) {
  if (kindOf(path) === "file") path = `${path}.md`;
  checkPath(path);
  await mustHaveParent(db, path);
  const title = nameOf(path).replace(/(\.[^.]+|\/)$/, "");
  const row = newEntry(person, path, path.endsWith(".txt") ? "" : `# ${title}\n`);
  await write(
    db,
    [db.insert(entry).values(row), db.insert(revision).values(newRevision(person, row.id, 1, row.source))],
    `${row.url} is already taken.`,
  );
  return row;
}

export async function read({ db }: Platform, id: string) {
  const { source, version, updatedBy } = await find(db, id);
  return { source, version, updatedBy };
}

export type Saved = { saved: true; version: number } | { saved: false; source: string; version: number; updatedBy: string };

/** `version` is the one the person started from. If someone saved since, nothing is written. */
export async function save(
  { db }: Platform,
  person: Person,
  { id, version, source }: { id: string; version: number; source: string },
): Promise<Saved> {
  const item = await find(db, id);
  mustChange(person, item);
  if (item.kind === "file") throw new Problem("Only text can be edited here.");
  checkSource(item.path, source);
  const conflict = async (): Promise<Saved> => {
    const { source, version, updatedBy } = await find(db, id);
    return { saved: false, source, version, updatedBy };
  };
  if (item.version !== version) return conflict();
  const next = version + 1;
  try {
    await db.batch([
      // Fails, and undoes the rest, if this version was saved in the meantime.
      db.insert(revision).values(newRevision(person, id, next, source)),
      db
        .update(entry)
        .set({ source, version: next, size: byteLength(source), updatedAt: Date.now(), updatedBy: person.name })
        .where(eq(entry.id, id)),
      bump(db),
    ]);
  } catch (error) {
    if (isTaken(error)) return conflict();
    throw error;
  }
  return { saved: true, version: next };
}

export async function setPublished({ db }: Platform, person: Person, id: string, published: boolean) {
  if (!canPublish(person.role)) throw new Problem("Writers can't publish. Ask an editor.");
  const item = await find(db, id);
  if (item.path === "") throw new Problem("The top of the site can't be hidden.");
  await db.batch([db.update(entry).set({ published }).where(eq(entry.id, id)), bump(db)]);
}

export async function move({ db }: Platform, person: Person, id: string, to: string) {
  const item = await find(db, id);
  const path = to.replace(/^\/+/, "");
  if (item.kind === "folder" && !path.endsWith("/")) throw new Problem("End the name of a folder with /");
  if (kindOf(path) !== item.kind || (item.kind === "file" && !sameExtension(item.path, path))) {
    throw new Problem("Keep the extension of the file.");
  }
  if (path === item.path) return item.url;
  checkPath(path);
  if (item.kind === "folder" && path.startsWith(item.path)) throw new Problem("A folder can't move into itself.");
  const all = await mustChangeAll(db, person, item);
  await mustHaveParent(db, path);
  const moved = all.map((each) => {
    const next = path + each.path.slice(item.path.length);
    return { id: each.id, path: next, url: urlOf(next) };
  });
  // One statement, however many entries the folder has.
  const list = sql`json_each(${JSON.stringify(moved)})`;
  const column = (name: string) =>
    sql`(select value ->> ${sql.raw(`'${name}'`)} from ${list} where value ->> 'id' = ${entry.id})`;
  await write(
    db,
    [
      db
        .update(entry)
        .set({ path: column("path"), url: column("url") })
        .where(sql`${entry.id} in (select value ->> 'id' from ${list})`),
    ],
    `${urlOf(path)} is already taken.`,
  );
  return urlOf(path);
}

const sameExtension = (a: string, b: string) =>
  a.split(".").at(-1)?.toLowerCase() === b.split(".").at(-1)?.toLowerCase();

/** Moves an entry and everything in it to the trash. */
export async function remove({ db }: Platform, person: Person, id: string) {
  const item = await find(db, id);
  await mustChangeAll(db, person, item);
  await db.batch([
    db.update(entry).set({ deletedAt: Date.now() }).where(and(within(item.path), isNull(entry.deletedAt))),
    bump(db),
  ]);
}

/** What was deleted, without the contents of deleted folders. */
export async function trash({ db }: Platform) {
  const rows = await db
    .select({ id: entry.id, path: entry.path, deletedAt: entry.deletedAt })
    .from(entry)
    .where(isNotNull(entry.deletedAt))
    .orderBy(desc(entry.deletedAt), entry.path);
  const folders = rows.filter(({ path }) => path.endsWith("/"));
  return rows
    .filter(
      (row) =>
        !folders.some(
          (folder) => folder.id !== row.id && folder.deletedAt === row.deletedAt && row.path.startsWith(folder.path),
        ),
    )
    .map(({ id, path, deletedAt }) => ({ id, path, deletedAt: deletedAt as number }));
}

export async function restore({ db }: Platform, person: Person, id: string) {
  if (!canPublish(person.role)) throw new Problem("Ask an editor to restore this.");
  const [item] = await db.select().from(entry).where(and(eq(entry.id, id), isNotNull(entry.deletedAt)));
  if (!item) throw new Problem("This is no longer in the trash.");
  await mustHaveParent(db, item.path);
  await write(
    db,
    [
      db
        .update(entry)
        .set({ deletedAt: null })
        .where(and(within(item.path), eq(entry.deletedAt, item.deletedAt as number))),
    ],
    `${item.url} is taken by something newer. Move that first.`,
  );
}

/** Deletes everything in the trash for good, with its history and files. */
export async function emptyTrash({ db, files }: Platform, person: Person) {
  if (!canManage(person.role)) throw new Problem("Only owners can empty the trash.");
  const gone = db.select({ id: entry.id }).from(entry).where(isNotNull(entry.deletedAt));
  const stored = await db
    .select({ id: entry.id })
    .from(entry)
    .where(and(isNotNull(entry.deletedAt), eq(entry.kind, "file")));
  if (stored.length) await files.delete(stored.map(({ id }) => id));
  await db.batch([
    db.delete(revision).where(inArray(revision.entryId, gone)),
    db.delete(passage).where(inArray(passage.entryId, gone)),
    db.delete(entry).where(isNotNull(entry.deletedAt)),
  ]);
}

export const history = ({ db }: Platform, id: string) =>
  db
    .select({ version: revision.version, savedAt: revision.savedAt, savedBy: revision.savedBy })
    .from(revision)
    .where(eq(revision.entryId, id))
    .orderBy(desc(revision.version))
    .limit(100);

export async function readVersion({ db }: Platform, id: string, version: number) {
  const [row] = await db
    .select({ source: revision.source })
    .from(revision)
    .where(and(eq(revision.entryId, id), eq(revision.version, version)));
  if (!row) throw new Problem("This version no longer exists.");
  return row.source;
}
