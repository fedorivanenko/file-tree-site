// Every change to the tree. Each one checks what the person's role allows.
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { checkPath, isPlain, type Kind, kindOf, nameOf, parentOf, urlOf } from "./paths.ts";
import type { Db, Platform } from "../platform/types.ts";
import { Problem } from "../db/problem.ts";
import { canChange, canManage, canPublish, type Person } from "../auth/roles.ts";
import { entry, moved as movedTable, passage, revision } from "../db/schema.ts";
import { type Attribute, type Block, checkDocument, isBlank, readDocument, toBlock, writeDocument } from "./document.ts";
import { type Find, openLinks, pinLinks } from "./links.ts";
import { type Entry, finder, renderVersion, sizeOf, snapshot } from "./tree.ts";
import { bump } from "../db/settings.ts";

const LARGEST_NOTE = 1_000_000;

/** Entries at or below a path. */
const within = (path: string) =>
  path.endsWith("/") ? sql`substr(${entry.path}, 1, ${path.length}) = ${path}` : eq(entry.path, path);

const isText = (kind: Kind) => kind === "folder" || kind === "note";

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

export function mustFit(source: string) {
  if (sizeOf(source) > LARGEST_NOTE) throw new Problem("This text is too long. Split it into two notes.");
  return source;
}

/** The form in which the database keeps a text. */
function store(find: Find<Entry>, path: string, source: string) {
  return mustFit(isPlain(path) ? source : writeDocument(pinLinks(find, path, readDocument(source))));
}

/** The form in which people edit and export a text. */
export const open = (find: Find<Entry>, path: string, source: string) =>
  isPlain(path) ? source : writeDocument(openLinks(find, path, readDocument(source)));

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
  size: sizeOf(source),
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
  if (!isText(kindOf(path))) throw new Problem(`Notes have no extension. Leave out ${/\.[^.]*$/.exec(path)?.[0]}`);
  checkPath(path);
  await mustHaveParent(db, path);
  const title = nameOf(path).replace(/\/$/, "");
  const row = newEntry(person, path, isPlain(path) ? "" : writeDocument({ attributes: [], content: [toBlock(title, "h1")] }));
  await write(
    db,
    [db.insert(entry).values(row), db.insert(revision).values(newRevision(person, row.id, 1, row.source))],
    `${row.url} is already taken.`,
  );
  return row;
}

/** The text to edit, and the one that visitors get. */
export async function read({ db }: Platform, id: string) {
  const { path, source, draft, edits } = await find(db, id);
  return { source: open(await finder(db), path, draft ?? source), edits };
}

export type Saved = { saved: true; edits: number } | { saved: false; source: string; html: string; edits: number; draftBy: string };

/** A draft that is replaced after this long is kept in the history. */
const KEEP_AFTER = 10 * 60 * 1000;

const isAt = (id: string, edits: number) => and(eq(entry.id, id), eq(entry.edits, edits), isNull(entry.deletedAt));

/** Copies the draft to the history, unless someone has changed it since `edits`. */
const keepDraft = (db: Db, id: string, edits: number, { by, isDraft }: { by: string; isDraft: boolean }) =>
  db.insert(revision).select(
    // The columns are in the order of the table.
    sql`select ${entry.id}, ${entry.version} + 1, ${entry.draft}, ${Date.now()}, ${by}, ${Number(isDraft)}
      from ${entry} where ${isAt(id, edits)} and ${entry.draft} is not null`,
  );

/**
 * Saves the draft; visitors notice nothing. `edits` is what the person started
 * from. If someone saved since, nothing is written. With `keep`, the text that
 * is replaced goes to the history in any case.
 */
export async function saveDraft(
  { db }: Platform,
  person: Person,
  { id, edits, source, keep = false }: { id: string; edits: number; source: string; keep?: boolean },
): Promise<Saved> {
  const item = await find(db, id);
  mustChange(person, item);
  if (!isText(item.kind)) throw new Problem("Only text can be edited here.");
  const links = await finder(db);
  const next = store(links, item.path, source);
  const now = Date.now();
  const isKept =
    item.draft !== null && (keep || item.draftBy !== person.name || now - (item.draftAt ?? 0) > KEEP_AFTER);
  const isSame = next === store(links, item.path, item.source);
  const update = db
    .update(entry)
    .set({
      draft: isSame ? null : next,
      draftBy: isSame ? null : person.name,
      draftAt: isSame ? null : isKept || item.draft === null ? now : item.draftAt,
      edits: edits + 1,
      ...(isKept ? { version: sql`${entry.version} + 1` } : {}),
    })
    .where(isAt(id, edits))
    .returning({ id: entry.id });
  const [written] = (isKept
    ? ((await db.batch([keepDraft(db, id, edits, { by: item.draftBy ?? "", isDraft: true }), update, bump(db)])) as unknown[]).slice(1)
    : await db.batch([update, bump(db)])) as { id: string }[][];
  if (written.length) return { saved: true, edits: edits + 1 };
  const theirs = await find(db, id);
  const other = theirs.draft ?? theirs.source;
  return { saved: false, source: open(links, theirs.path, other), html: await renderVersion(db, theirs.path, other), edits: theirs.edits, draftBy: theirs.draftBy ?? theirs.updatedBy };
}

/**
 * Changes one attribute of the draft, or adds it. Without a value it is removed.
 * It can't undo what others write at the same time, so nobody has to be asked.
 */
export async function setAttribute(platform: Platform, person: Person, { id, name, value }: { id: string; name: string; value: Block }) {
  const key = name.trim();
  const { _key, children = [], markDefs = [] } = value;
  const changed: Attribute = [key, { _type: "block", _key, style: "normal", children, markDefs }];
  const isRemoved = isBlank(value);
  if (!isRemoved) checkDocument({ attributes: [changed], content: [] });
  for (let tries = 0; tries < 5; tries++) {
    const { path, edits, source } = { ...(await find(platform.db, id)), ...(await read(platform, id)) };
    if (isPlain(path)) throw new Problem("Text files have no attributes.");
    const { attributes, content } = readDocument(source);
    const isKnown = attributes.some(([each]) => each === key);
    const next = isKnown ? attributes.map((each) => (each[0] === key ? changed : each)) : [...attributes, changed];
    const document = { attributes: isRemoved ? next.filter((each) => each !== changed) : next, content };
    if ((await saveDraft(platform, person, { id, edits, source: writeDocument(document) })).saved) return;
  }
  throw new Problem("Someone is changing this right now. Try again.");
}

/** Makes an earlier version the draft. The current one goes to the history. */
export async function reuse(platform: Platform, person: Person, { id, version, edits }: { id: string; version: number; edits: number }) {
  const { saved } = await saveDraft(platform, person, { id, edits, source: await findVersion(platform.db, id, version), keep: true });
  if (!saved) throw new Problem("Someone changed this a moment ago. Look at it again first.");
}

/** Shows an entry to visitors, with the draft as its new text. */
export async function publish({ db }: Platform, person: Person, id: string, edits: number) {
  if (!canPublish(person.role)) throw new Problem("Writers can't publish. Ask an editor.");
  const { path, draft } = await find(db, id);
  const CHANGED = "Someone changed this a moment ago. Look at it again, then publish.";
  if (draft === null) {
    const show = db.update(entry).set({ published: true }).where(isAt(id, edits)).returning({ id: entry.id });
    const [shown] = (await db.batch([show, bump(db)])) as { id: string }[][];
    if (!shown.length) throw new Problem(CHANGED);
    return;
  }
  if (!isPlain(path)) checkDocument(readDocument(draft));
  const [, written] = (await db.batch([
    keepDraft(db, id, edits, { by: person.name, isDraft: false }),
    db
      .update(entry)
      .set({
        source: draft,
        draft: null,
        draftBy: null,
        draftAt: null,
        published: true,
        version: sql`${entry.version} + 1`,
        size: sizeOf(draft),
        updatedAt: Date.now(),
        updatedBy: person.name,
      })
      .where(isAt(id, edits))
      .returning({ id: entry.id }),
    bump(db),
  ])) as { id: string }[][];
  if (!written.length) throw new Problem(CHANGED);
}

export async function hide({ db }: Platform, person: Person, id: string) {
  if (!canPublish(person.role)) throw new Problem("Writers can't hide anything. Ask an editor.");
  const item = await find(db, id);
  if (item.path === "") throw new Problem("The top of the site can't be hidden.");
  await db.batch([db.update(entry).set({ published: false }).where(eq(entry.id, id)), bump(db)]);
}

/** Goes back to the published text. The draft stays in the history. */
export async function discard(platform: Platform, person: Person, id: string, edits: number) {
  const { source } = await find(platform.db, id);
  const { saved } = await saveDraft(platform, person, { id, edits, source, keep: true });
  if (!saved) throw new Problem("Someone changed this a moment ago. Look at it again first.");
}

/** Moves or renames an entry, at once and for everyone. Its old addresses lead to the new ones. */
export async function move({ db }: Platform, person: Person, id: string, to: string) {
  const item = await find(db, id);
  const path = to.replace(/^\/+/, "");
  if (item.kind === "folder" && !path.endsWith("/")) throw new Problem("End the name of a folder with /");
  const isSameKind = kindOf(path) === item.kind && isPlain(path) === isPlain(item.path);
  if (!isSameKind || (item.kind === "file" && !sameExtension(item.path, path))) {
    throw new Problem(item.kind === "note" && !isPlain(item.path) ? "Notes have no extension." : "Keep the extension of the file.");
  }
  if (path === item.path) return item.url;
  checkPath(path);
  if (item.kind === "folder" && path.startsWith(item.path)) throw new Problem("A folder can't move into itself.");
  const all = await mustChangeAll(db, person, item);
  await mustHaveParent(db, path);
  const moved = all.map((each) => {
    const next = path + each.path.slice(item.path.length);
    return { id: each.id, from: each.path, path: next, url: urlOf(next) };
  });
  const links = await finder(db);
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
      db
        .insert(movedTable)
        .select(sql`select value ->> 'from', value ->> 'id' from ${list} where true`)
        .onConflictDoUpdate({ target: movedTable.path, set: { entryId: sql`excluded.entryId` } }),
      ...all.flatMap((each) => pinned(db, links, each)),
    ],
    `${urlOf(path)} is already taken.`,
  );
  return urlOf(path);
}

/**
 * Links that were imported, or written before their target was there, still depend
 * on the folder that the text is in. Before it moves, they get their targets.
 */
function pinned(db: Db, find: Find<Entry>, { id, path, kind, source, draft, edits, version }: Entry) {
  if (!isText(kind) || isPlain(path)) return [];
  const pin = (text: string) => {
    try {
      return writeDocument(pinLinks(find, path, readDocument(text)));
    } catch {
      return text;
    }
  };
  const next = { source: pin(source), draft: draft === null ? null : pin(draft) };
  if (next.source === source && next.draft === draft) return [];
  // Not if someone has saved it in the meantime.
  return [db.update(entry).set(next).where(and(isAt(id, edits), eq(entry.version, version)))];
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
  if (item.kind !== "media") await mustHaveParent(db, item.path);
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
    .where(and(isNotNull(entry.deletedAt), inArray(entry.kind, ["file", "media"])));
  if (stored.length) await files.delete(stored.map(({ id }) => id));
  await db.batch([
    db.delete(revision).where(inArray(revision.entryId, gone)),
    db.delete(passage).where(inArray(passage.entryId, gone)),
    db.delete(movedTable).where(inArray(movedTable.entryId, gone)),
    db.delete(entry).where(isNotNull(entry.deletedAt)),
  ]);
}

export const history = ({ db }: Platform, id: string) =>
  db
    .select({ version: revision.version, savedAt: revision.savedAt, savedBy: revision.savedBy, isDraft: revision.isDraft })
    .from(revision)
    .where(eq(revision.entryId, id))
    .orderBy(desc(revision.version))
    .limit(100);

async function findVersion(db: Db, id: string, version: number) {
  const [row] = await db
    .select({ source: revision.source })
    .from(revision)
    .where(and(eq(revision.entryId, id), eq(revision.version, version)));
  if (!row) throw new Problem("This version no longer exists.");
  return row.source;
}

export async function readVersion({ db }: Platform, id: string, version: number) {
  const { path } = await find(db, id);
  return renderVersion(db, path, await findVersion(db, id, version));
}
