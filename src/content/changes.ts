// Every change to the tree. Each one checks what the person's role allows.
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { canChange, canManage, canPublish, type Person } from "../auth/roles.ts";
import { Problem } from "../db/problem.ts";
import { entry, moved as movedTable, passage, revision, setting } from "../db/schema.ts";
import type { Db, Platform } from "../platform/types.ts";
import { type Attribute, type Block, checkText, type Document, isBlank, mustBeWhole, readDocument, toBlock, toDocument } from "./document.ts";
import { toMarkdown } from "./markdown.ts";
import { isFeature, isState, keyOf } from "./features.ts";
import { type Find, open, store } from "./links.ts";
import { baseOf, checkPath, type Kind, kindOf, nameOf, parentOf, urlOf } from "./paths.ts";
import { isLive, mustFit, newEntry, newRevision, sizeOf, write } from "./store.ts";
import { type Entry, finder, renderVersion, findEntryByPath } from "./tree.ts";

/** Entries at or below a path. */
const within = (path: string) => (path.endsWith("/") ? sql`substr(${entry.path}, 1, ${path.length}) = ${path}` : eq(entry.path, path));

const isText = (kind: Kind) => kind === "folder" || kind === "note";

async function find(db: Db, id: string) {
  const [item] = await db
    .select()
    .from(entry)
    .where(and(eq(entry.id, id), isLive));
  if (!item) throw new Problem("This no longer exists. Reload the page.", "missing");
  return item;
}

export function mustChange(person: Person, item: Entry) {
  if (!canChange(person.role, item)) throw new Problem("Writers can only change drafts. Ask an editor.", "access");
}

/** Moving or deleting a folder affects everything in it. */
async function mustChangeAll(db: Db, person: Person, item: Entry) {
  mustChange(person, item);
  if (item.path === "") throw new Problem("The top of the site can't be moved, hidden or deleted.");
  const all = await db
    .select()
    .from(entry)
    .where(and(within(item.path), isLive));
  for (const each of all) mustChange(person, each);
  return all;
}

export async function mustHaveParent(db: Db, path: string) {
  const parent = parentOf(path);
  if (!(await findEntryByPath(db, parent))) throw new Problem(`There is no folder ${parent}`);
}

async function findFolder(db: Db, id: string) {
  const [folder] = await db
    .select({ path: entry.path })
    .from(entry)
    .where(and(eq(entry.id, id), eq(entry.kind, "folder"), isLive));
  if (!folder) throw new Problem("That folder no longer exists. Reload the page.");
  return folder.path;
}

function pathOf(folder: string, name: string, kind: Kind) {
  if (!name) throw new Problem("Write a name.");
  if (name.includes("/")) throw new Problem("A name can't have a / in it.");
  return folder + name + (kind === "folder" ? "/" : "");
}

/** New notes and folders start as drafts, with their name as the title unless there is a text. */
export async function create(
  { db }: Platform,
  person: Person,
  { folder, name, kind, text }: { folder: string; name: string; kind: "folder" | "note"; text?: Document },
) {
  const path = pathOf(await findFolder(db, folder), name, kind);
  if (!isText(kindOf(path))) throw new Problem(`Notes have no extension. Leave out ${name.slice(baseOf(name).length)}`);
  checkPath(path);
  if (text !== undefined) {
    mustBeWhole(text);
    checkText(text);
  }
  const first = text ?? { attributes: [], content: [toBlock(name, "h1")] };
  const row = newEntry(person.name, path, store(await finder(db), path, first));
  await write(db, [db.insert(entry).values(row), db.insert(revision).values(newRevision(person.name, row.id, 1, row.source))], `${row.url} is already taken.`);
  return row;
}

/** The text to edit, and the one that visitors get. */
export async function read({ db }: Platform, id: string) {
  const { path, source, draft, edits } = await find(db, id);
  return { text: open(await finder(db), path, draft ?? source), edits };
}

export type Saved = { saved: true; edits: number } | { saved: false; text: Document; html: string; edits: number; draftBy: string };

/** A draft that is replaced after this long is kept in the history. */
const KEEP_AFTER = 10 * 60 * 1000;

const isAt = (id: string, edits: number) => and(eq(entry.id, id), eq(entry.edits, edits), isLive);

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
  { id, edits, text, keep = false }: { id: string; edits: number; text: Document; keep?: boolean },
): Promise<Saved> {
  mustBeWhole(toDocument(text));
  const item = await find(db, id);
  return save(db, person, item, { edits, keep, next: mustFit(store(await finder(db), item.path, text)) });
}

/** The same without the attributes, which stay as they are. */
export async function saveBody(platform: Platform, person: Person, { body, ...about }: { id: string; edits: number; body: Block[]; keep: boolean }) {
  const { text } = await read(platform, about.id);
  return saveDraft(platform, person, { ...about, text: { attributes: text.attributes, content: body } });
}

/** `next` is a text as the database keeps it. */
async function save(db: Db, person: Person, item: Entry, { edits, next, keep }: { edits: number; next: string; keep: boolean }): Promise<Saved> {
  const { id, path } = item;
  mustChange(person, item);
  if (!isText(item.kind)) throw new Problem("Only text can be edited here.");
  const links = await finder(db);
  const now = Date.now();
  const isKept = item.draft !== null && (keep || item.draftBy !== person.name || now - (item.draftAt ?? 0) > KEEP_AFTER);
  // Texts that were imported have their links as they were written there.
  const isSame = renew(links, path, next) === renew(links, path, item.source);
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
  const written =
    (await write(db, [...(isKept ? [keepDraft(db, id, edits, { by: item.draftBy ?? "", isDraft: true })] : []), update], undefined, "draftRevision")).at(-1) ??
    [];
  if (written.length) return { saved: true, edits: edits + 1 };
  const theirs = await find(db, id);
  const other = theirs.draft ?? theirs.source;
  return {
    saved: false,
    text: open(links, path, other),
    html: await renderVersion(db, path, other),
    edits: theirs.edits,
    draftBy: theirs.draftBy ?? theirs.updatedBy,
  };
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
  if (!isRemoved) checkText({ attributes: [changed], content: [] });
  for (let tries = 0; tries < 5; tries++) {
    const { edits, text } = await read(platform, id);
    const { attributes, content } = text;
    const isKnown = attributes.some(([each]) => each === key);
    const next = isKnown ? attributes.map((each) => (each[0] === key ? changed : each)) : [...attributes, changed];
    const document = { attributes: isRemoved ? next.filter((each) => each !== changed) : next, content };
    if ((await saveDraft(platform, person, { id, edits, text: document })).saved) return;
  }
  throw new Problem("Someone is changing this right now. Try again.");
}

const LATE = "Someone changed this a moment ago. Look at it again first.";

/** Makes an earlier version the draft. The current one goes to the history. */
export async function reuse({ db }: Platform, person: Person, { id, version, edits }: { id: string; version: number; edits: number }) {
  const next = await findVersion(db, id, version);
  if (!(await save(db, person, await find(db, id), { edits, next, keep: true })).saved) throw new Problem(LATE);
}

/** Shows an entry to visitors, with the draft as its new text. */
export async function publish({ db }: Platform, person: Person, id: string, edits: number) {
  if (!canPublish(person.role)) throw new Problem("Writers can't publish. Ask an editor.");
  const { draft, removing } = await find(db, id);
  if (removing) throw new Problem("Someone has deleted this. Restore it first.");
  if (draft === null) {
    const [shown] = await write(db, [db.update(entry).set({ published: true }).where(isAt(id, edits)).returning({ id: entry.id })]);
    if (!shown.length) throw new Problem(LATE);
    return;
  }
  checkText(readDocument(draft));
  const [, written] = await write(db, [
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
  ]);
  if (!written.length) throw new Problem(LATE);
}

export async function hide({ db }: Platform, person: Person, id: string) {
  if (!canPublish(person.role)) throw new Problem("Writers can't hide anything. Ask an editor.");
  const item = await find(db, id);
  if (item.path === "") throw new Problem("The top of the site can't be hidden.");
  await write(db, [db.update(entry).set({ published: false }).where(eq(entry.id, id))]);
}

/** Goes back to the published text. The draft stays in the history. */
export async function discard({ db }: Platform, person: Person, id: string, edits: number) {
  const item = await find(db, id);
  if (!(await save(db, person, item, { edits, next: item.source, keep: true })).saved) throw new Problem(LATE);
}

/** The extension of a file can be left out. */
export async function rename(platform: Platform, person: Person, id: string, name: string) {
  const item = await find(platform.db, id);
  const old = nameOf(item.path);
  const extension = item.kind === "folder" ? "" : old.slice(baseOf(old).length);
  return place(platform, person, item, parentOf(item.path), name && baseOf(name) === name ? name + extension : name);
}

export async function move(platform: Platform, person: Person, id: string, folderId: string) {
  const item = await find(platform.db, id);
  return place(platform, person, item, await findFolder(platform.db, folderId), nameOf(item.path).replace(/\/$/, ""));
}

/** Moves or renames an entry, at once and for everyone. Its old addresses lead to the new ones. */
async function place({ db }: Platform, person: Person, item: Entry, folder: string, name: string) {
  const path = pathOf(folder, name, item.kind);
  if (kindOf(path) !== item.kind || (item.kind === "file" && !sameExtension(item.path, path))) {
    throw new Problem(item.kind === "note" ? "Notes have no extension." : "Keep the extension of the file.");
  }
  const placed = { name: nameOf(path), url: urlOf(path) };
  if (path === item.path) return placed;
  checkPath(path);
  if (item.kind === "folder" && path.startsWith(item.path)) throw new Problem("A folder can't move into itself.");
  const all = await mustChangeAll(db, person, item);
  const moved = all.map((each) => {
    const next = path + each.path.slice(item.path.length);
    return { id: each.id, from: each.path, path: next, url: urlOf(next) };
  });
  const links = await finder(db);
  // One statement, however many entries the folder has.
  const list = sql`json_each(${JSON.stringify(moved)})`;
  const column = (name: string) => sql`(select value ->> ${sql.raw(`'${name}'`)} from ${list} where value ->> 'id' = ${entry.id})`;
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
        .onConflictDoUpdate({
          target: movedTable.path,
          set: { entryId: sql`excluded.entryId` },
          // An old address that visitors use doesn't go to a draft.
          setWhere: sql`exists (select 1 from ${entry} where ${entry.id} = excluded.entryId and ${entry.published})
            or not exists (select 1 from ${entry} where ${entry.id} = ${movedTable.entryId} and ${entry.published} and ${isLive})`,
        }),
      ...all.flatMap((each) => pinned(db, links, each)),
    ],
    `${placed.url} is already taken.`,
  );
  return placed;
}

/** A stored text with the targets its links have now. One that can't be read stays as it is. */
function renew(find: Find<Entry>, path: string, stored: string) {
  try {
    return store(find, path, open(find, path, stored));
  } catch {
    return stored;
  }
}

/**
 * Links that were imported, or written before their target was there, still depend
 * on the folder that the text is in. Before it moves, they get their targets.
 */
function pinned(db: Db, find: Find<Entry>, { id, path, kind, source, draft, edits, version }: Entry) {
  if (!isText(kind)) return [];
  const next = { source: renew(find, path, source), draft: draft === null ? null : renew(find, path, draft) };
  if (next.source === source && next.draft === draft) return [];
  // Not if someone has saved it in the meantime.
  return [
    db
      .update(entry)
      .set(next)
      .where(and(isAt(id, edits), eq(entry.version, version))),
  ];
}

const sameExtension = (a: string, b: string) => a.split(".").at(-1)?.toLowerCase() === b.split(".").at(-1)?.toLowerCase();

const toTrash = (db: Db, path: string) =>
  db
    .update(entry)
    .set({ deletedAt: Date.now(), removing: false })
    .where(and(within(path), isLive));

/**
 * Deletes an entry and everything in it. What visitors can see is only marked, until that is
 * published. The rest goes to the trash at once. Answers whether it did.
 */
export async function remove({ db }: Platform, person: Person, id: string) {
  const item = await find(db, id);
  await mustChangeAll(db, person, item);
  // In a hidden folder there is nothing that visitors can see.
  if (item.published) await write(db, [db.update(entry).set({ removing: true }).where(eq(entry.id, id))], undefined, "draftRevision");
  else await write(db, [toTrash(db, item.path)]);
  return !item.published;
}

/** Moves what was deleted to the trash, for visitors too. */
export async function publishRemoval({ db }: Platform, person: Person, id: string) {
  if (!canPublish(person.role)) throw new Problem("Writers can't publish. Ask an editor.");
  const item = await find(db, id);
  // Someone else can have kept it in the meantime.
  if (!item.removing) throw new Problem(LATE);
  await write(db, [toTrash(db, item.path)]);
}

/** Takes back a deletion that was not published. */
export async function keep({ db }: Platform, person: Person, id: string) {
  mustChange(person, await find(db, id));
  await write(db, [db.update(entry).set({ removing: false }).where(eq(entry.id, id))], undefined, "draftRevision");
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
    .filter((row) => !folders.some((folder) => folder.id !== row.id && folder.deletedAt === row.deletedAt && row.path.startsWith(folder.path)))
    .map(({ id, path, deletedAt }) => ({ id, path, deletedAt: deletedAt as number }));
}

export async function restore({ db }: Platform, person: Person, id: string) {
  if (!canPublish(person.role)) throw new Problem("Ask an editor to restore this.");
  const [item] = await db
    .select()
    .from(entry)
    .where(and(eq(entry.id, id), isNotNull(entry.deletedAt)));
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
  await write(db, [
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

/** The domain that search engines should list when the site has several. */
export async function setDomain({ db }: Platform, person: Person, input: string) {
  if (!canManage(person.role)) throw new Problem("Only owners can do this.");
  const domain = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  if (domain && !/^([a-z\d-]+\.)+[a-z\d-]+$/.test(domain)) throw new Problem("Write the domain like example.com");
  await write(db, [
    domain
      ? db
          .insert(setting)
          .values({ key: "domain", value: domain })
          .onConflictDoUpdate({ target: setting.key, set: { value: domain } })
      : db.delete(setting).where(eq(setting.key, "domain")),
  ]);
}

/** Turns a part of the site on or off; see features.ts. */
export async function setFeature({ db }: Platform, person: Person, name: string, state: string) {
  if (!canManage(person.role)) throw new Problem("Only owners can do this.");
  if (!isFeature(name) || !isState(state)) throw new Problem("This feature no longer exists. Reload the page.");
  await write(db, [
    db
      .insert(setting)
      .values({ key: keyOf(name), value: state })
      .onConflictDoUpdate({ target: setting.key, set: { value: state } }),
  ]);
}

/** Compare a saved revision or the published copy against the latest draft. */
export async function compareText({ db }: Platform, id: string, version: number) {
  const item = await find(db, id);
  if (!isText(item.kind)) throw new Problem("Choose a note or folder.");
  const lookup = await finder(db);
  const lines = (source: string) => {
    const { attributes, content } = open(lookup, item.path, source);
    return [...attributes.map(([key, value]) => key + " = " + toMarkdown([value])), toMarkdown(content)].join("\n");
  };
  return { before: version ? lines(await findVersion(db, id, version)) : item.published ? lines(item.source) : "", after: lines(item.draft ?? item.source) };
}

export async function setSiteMetadata({ db }: Platform, person: Person, data: import("./metadata.ts").Metadata) {
  if (!canManage(person.role)) throw new Problem("Only owners can do this.");
  const { title, description, image } = data;
  if (title.length > 200 || description.length > 1000 || image.length > 2048) throw new Problem("Shorten the metadata fields.");
  if (image.trim() && !/^\/(?!\/)[^\\\s]+$/.test(image.trim())) throw new Problem("Use a path on this site, like /cover.png.");
  const rows = Object.entries({ title, description, image }).map(([field, text]) => ({ key: "meta." + field, value: text.trim() }));
  await write(db, [
    db
      .insert(setting)
      .values(rows)
      .onConflictDoUpdate({ target: setting.key, set: { value: sql`excluded.value` } }),
  ]);
}
