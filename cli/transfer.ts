// Moves the whole tree to and from a folder of files. Runs in Node, for the CLI.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import { type Item, loadAll, readAll } from "../src/content/archive.ts";
import { type Document, toDocument } from "../src/content/document.ts";
import { IMAGE, kindOf, MEDIA } from "../src/content/paths.ts";
import { Problem } from "../src/db/problem.ts";
import type { Db, Files } from "../src/platform/types.ts";

/** Holds the description and metadata of the folder it is in. */
const DESCRIPTION = ".folder.json";
/** What the names of notes end with in a folder of files. */
const NOTE = ".note.json";

/** `published: false` is only in files; the database has a column for it. */
const toFile = (text: Document, published: boolean) => `${JSON.stringify({ ...(published ? {} : { published }), ...text }, null, 2)}\n`;

function fromFile(name: string, content: string) {
  try {
    const read = JSON.parse(content);
    const { published = true } = read;
    if (typeof published !== "boolean") throw new Problem("published must be true or false");
    return { text: toDocument(read), published };
  } catch (error) {
    throw new Problem(`${name}: ${error instanceof Problem ? error.message : "This text can't be read."}`);
  }
}

const TYPES: Record<string, string> = {
  aac: "audio/aac",
  avif: "image/avif",
  csv: "text/csv",
  flac: "audio/flac",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  json: "application/json",
  m4a: "audio/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  oga: "audio/ogg",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain",
  wav: "audio/wav",
  webm: "video/webm",
  webp: "image/webp",
};

async function readFolder(directory: string, folder: string): Promise<Item[]> {
  const files = await readdir(directory, { withFileTypes: true });
  const read = (name: string) => readFile(path.join(directory, name), "utf8");
  const items: Item[] = [];
  if (folder !== MEDIA) {
    const isDescribed = files.some(({ name }) => name === DESCRIPTION);
    const described = isDescribed ? fromFile(folder + DESCRIPTION, await read(DESCRIPTION)) : { text: { attributes: [], content: [] }, published: true };
    items.push({ path: folder, ...described });
  }
  for (const file of files) {
    if (file.name.startsWith(".")) continue;
    const at = folder + file.name;
    if (file.isDirectory()) items.push(...(await readFolder(path.join(directory, file.name), `${at}/`)));
    else if (at.endsWith(NOTE)) items.push({ path: at.slice(0, -NOTE.length), ...fromFile(at, await read(file.name)) });
    else if (kindOf(at) === "note") throw new Problem(`${at} has no extension, so it is not clear what it is.`);
    else {
      const data = new Uint8Array(await readFile(path.join(directory, file.name)));
      const { width, height } = IMAGE.test(at) ? imageSize(data) : {};
      const mime = TYPES[path.extname(at).slice(1).toLowerCase()] ?? "application/octet-stream";
      items.push({ path: at, published: true, file: { data, mime, width: width && Math.round(width), height: height && Math.round(height) } });
    }
  }
  return items;
}

/** Adds the files of a folder. With `replace`, what is there now goes to the trash. */
export async function importFrom(data: { db: Db; files: Files }, directory: string, replace: boolean) {
  const items = await readFolder(directory, "");
  await loadAll(data, items, replace);
  return items.length - 1;
}

/** Writes the tree to an empty folder. */
export async function exportTo(data: { db: Db; files: Files }, directory: string) {
  await mkdir(directory, { recursive: true });
  if ((await readdir(directory)).length) throw new Problem(`${directory} is not empty.`);
  const items = await readAll(data);
  for (const { path: at, published, text, read } of items) {
    const target = path.join(directory, at);
    const isFolder = kindOf(at) === "folder";
    await mkdir(isFolder ? target : path.dirname(target), { recursive: true });
    if (text) await writeFile(isFolder ? path.join(target, DESCRIPTION) : target + NOTE, toFile(text, published));
    else {
      const stream = await read();
      if (!stream) throw new Problem(`${at} is missing from the file storage.`);
      await writeFile(target, new Uint8Array(await new Response(stream).arrayBuffer()));
    }
  }
  return { entries: items.length - 1, edited: items.filter(({ isEdited }) => isEdited).length };
}
