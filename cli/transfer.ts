// Moves the whole tree to and from a folder of files. Runs in Node, for the CLI.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, isNull } from "drizzle-orm";
import { imageSize } from "image-size";
import { checkPath, IMAGE, kindOf, urlOf } from "../src/content/paths.ts";
import type { Db, Files } from "../src/platform/types.ts";
import { Problem } from "../src/db/problem.ts";
import { entry, revision } from "../src/db/schema.ts";
import { fromFile, readSource, toFile } from "../src/content/source.ts";
import { bump } from "../src/db/settings.ts";

/** Holds the description and metadata of the folder it is in. */
const DESCRIPTION = ".folder.md";

const TYPES: Record<string, string> = {
  avif: "image/avif", csv: "text/csv", gif: "image/gif", jpeg: "image/jpeg", jpg: "image/jpeg", json: "application/json",
  mov: "video/quicktime", mp4: "video/mp4", pdf: "application/pdf", png: "image/png", svg: "image/svg+xml",
  webm: "video/webm", webp: "image/webp",
};

type Row = typeof entry.$inferInsert & { data?: Buffer };

async function readFolder(directory: string, folder: string): Promise<Row[]> {
  const rows: Row[] = [];
  const add = (row: Pick<Row, "path" | "published"> & Partial<Row>) => {
    if (row.path) checkPath(row.path);
    const now = Date.now();
    rows.push({ id: crypto.randomUUID(), url: urlOf(row.path), kind: kindOf(row.path), updatedAt: now, updatedBy: "import", ...row });
  };
  const files = await readdir(directory, { withFileTypes: true });
  const text = async (name: string) => {
    const content = await readFile(path.join(directory, name), "utf8");
    try {
      const { source, published } = name.endsWith(".txt") ? { source: content, published: true } : fromFile(content);
      if (!name.endsWith(".txt")) readSource(source);
      return { source, published, size: Buffer.byteLength(source) };
    } catch (error) {
      throw new Problem(`${folder}${name}: ${(error as Error).message}`);
    }
  };
  const described = files.some(({ name }) => name === DESCRIPTION);
  add({ path: folder, published: true, ...(described ? await text(DESCRIPTION) : {}) });
  for (const file of files) {
    if (file.name.startsWith(".")) continue;
    const at = folder + file.name;
    if (file.isDirectory()) rows.push(...(await readFolder(path.join(directory, file.name), `${at}/`)));
    else if (kindOf(at) === "note") add({ path: at, ...(await text(file.name)) });
    else {
      const data = await readFile(path.join(directory, file.name));
      const { width, height } = IMAGE.test(at) ? imageSize(data) : {};
      const mime = TYPES[path.extname(at).slice(1).toLowerCase()] ?? "application/octet-stream";
      add({ path: at, published: true, data, size: data.length, mime, width: width && Math.round(width), height: height && Math.round(height) });
    }
  }
  return rows;
}

/** Adds the files of a folder. With `replace`, what is there now goes to the trash. */
export async function importFrom({ db, files }: { db: Db; files: Files }, directory: string, replace: boolean) {
  const rows = await readFolder(directory, "");
  const urls = new Map<string, string>();
  for (const { url, path } of rows) {
    if (urls.has(url)) throw new Problem(`${urls.get(url)} and ${path} would both open at ${url}`);
    urls.set(url, path);
  }
  const existing = await db.select({ path: entry.path }).from(entry).where(isNull(entry.deletedAt));
  if (existing.length && !replace) throw new Problem("The site already has content. Add --replace to move it to the trash.");
  for (const { id, data, mime } of rows) {
    if (data) await files.put(id, new Uint8Array(data).buffer, mime ?? "");
  }
  const inserts = rows.flatMap(({ data, ...row }) => [
    db.insert(entry).values(row),
    ...(data
      ? []
      : [db.insert(revision).values({ entryId: row.id, version: 1, source: row.source ?? "", savedAt: row.updatedAt, savedBy: "import" })]),
  ]);
  await db.batch([
    // The root can't be restored from the trash, so it is replaced for good.
    db.delete(entry).where(eq(entry.path, "")),
    db.update(entry).set({ deletedAt: Date.now() }).where(isNull(entry.deletedAt)),
    ...inserts,
    bump(db),
  ]);
  return rows.length - 1;
}

/** Writes the tree, drafts included, to an empty folder. */
export async function exportTo({ db, files }: { db: Db; files: Files }, directory: string) {
  await mkdir(directory, { recursive: true });
  if ((await readdir(directory)).length) throw new Problem(`${directory} is not empty.`);
  const rows = await db.select().from(entry).where(isNull(entry.deletedAt)).orderBy(entry.path);
  for (const { id, path: at, kind, source, published } of rows) {
    const target = path.join(directory, at);
    if (kind === "folder") {
      await mkdir(target, { recursive: true });
      await writeFile(path.join(target, DESCRIPTION), toFile(source, published));
    } else if (kind === "note") {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, at.endsWith(".txt") ? source : toFile(source, published));
    } else {
      const stream = await files.get(id);
      if (!stream) throw new Problem(`${at} is missing from the file storage.`);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, new Uint8Array(await new Response(stream).arrayBuffer()));
    }
  }
  return rows.length - 1;
}
