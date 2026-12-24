// The whole tree at once, to save it somewhere else and to load it again.
import { eq } from "drizzle-orm";
import { Problem } from "../db/problem.ts";
import { entry, revision } from "../db/schema.ts";
import type { Platform } from "../platform/types.ts";
import { checkText, type Document } from "./document.ts";
import { open, store } from "./links.ts";
import { checkPath, kindOf, urlOf } from "./paths.ts";
import { isLive, newEntry, newRevision, write } from "./store.ts";
import { finder } from "./tree.ts";

type Data = Pick<Platform, "db" | "files">;
type File = { data: Uint8Array<ArrayBuffer>; mime: string; width?: number; height?: number };
/** `text` is what folders and notes have, and `file` everything else. */
export type Item = { path: string; published: boolean; text?: Document; file?: File };

/** Everything outside the trash: published texts, and drafts of what was never published. */
export async function readAll({ db, files }: Data) {
  const rows = await db.select().from(entry).where(isLive).orderBy(entry.path);
  const find = await finder(db);
  return rows.map(({ id, path, kind, source, draft, published }) => {
    const isText = kind === "folder" || kind === "note";
    return {
      path,
      published,
      /** Whether a published text has a draft, which is left out. */
      isEdited: published && draft !== null,
      text: isText ? open(find, path, published ? source : (draft ?? source)) : undefined,
      read: () => files.get(id),
    };
  });
}

/** Loads a tree. With `replace`, what is there now goes to the trash. */
export async function loadAll({ db, files }: Data, items: Item[], replace: boolean) {
  const urls = new Map<string, string>();
  for (const { path, text } of items) {
    const url = urlOf(path);
    if (urls.has(url)) throw new Problem(`${urls.get(url)} and ${path} would both open at ${url}`);
    urls.set(url, path);
    if (path) checkPath(path);
    if (text === undefined && kindOf(path) !== "file" && kindOf(path) !== "media") throw new Problem(`${path} has no text.`);
  }
  if (!replace && (await db.select({ id: entry.id }).from(entry).where(isLive).limit(1)).length) {
    throw new Problem("The site already has content. Add --replace to move it to the trash.");
  }
  const rows = items.map(({ path, published, text, file }) => {
    try {
      if (text !== undefined) checkText(text);
      // Links find their targets by address, until the text is saved or moved.
      const row = { ...newEntry("import", path, text === undefined ? "" : store(() => undefined, path, text)), published };
      if (!file) return { row };
      const { data, mime, width, height } = file;
      return { row: { ...row, size: data.length, mime, width, height }, data };
    } catch (error) {
      throw error instanceof Problem ? new Problem(`${path || "/"}: ${error.message}`) : error;
    }
  });
  for (const { row, data } of rows) if (data) await files.put(row.id, data.buffer, "mime" in row ? row.mime : "");
  await write(db, [
    // The root can't be restored from the trash, so it is replaced for good.
    db.delete(entry).where(eq(entry.path, "")),
    db.update(entry).set({ deletedAt: Date.now() }).where(isLive),
    ...rows.flatMap(({ row, data }) => [
      db.insert(entry).values(row),
      ...(data ? [] : [db.insert(revision).values(newRevision("import", row.id, 1, row.source))]),
    ]),
  ]);
}
