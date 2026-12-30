// Files that are not notes: images, videos and anything else.
import { and, eq, lt } from "drizzle-orm";
import { imageSize } from "image-size";
import type { Person } from "../auth/roles.ts";
import { Problem } from "../db/problem.ts";
import { entry, moved, upload } from "../db/schema.ts";
import type { Platform } from "../platform/types.ts";
import { mustChange, mustHaveParent } from "./changes.ts";
import { freePath } from "./media.ts";
import { checkPath, IMAGE, isMedium, kindOf, MEDIA, VIDEO } from "./paths.ts";
import { newEntry, write } from "./store.ts";
import { type Entry, findEntryByPath } from "./tree.ts";

const DAY = 24 * 60 * 60 * 1000;

type Size = { width?: number | null; height?: number | null };
/** The folder is MEDIA for what belongs to a text. */
type About = Size & { folder: string; name: string; type: string; size: number };

function measure(name: string, data: ArrayBuffer): Size {
  try {
    const { width, height } = imageSize(new Uint8Array(data));
    return { width: Math.round(width), height: Math.round(height) };
  } catch {
    throw new Problem(`${name} is not an image that browsers can show.`);
  }
}

const formatLimit = (bytes: number) => (bytes >= 1e9 ? `${Math.floor(bytes / 1e9)} GB` : `${Math.floor(bytes / 1e6)} MB`);

async function check({ db, files }: Platform, person: Person, { folder, name, size }: About): Promise<{ path: string; existing?: Entry }> {
  const isMedia = folder === MEDIA;
  if (isMedia && !isMedium(name)) {
    throw new Problem(`${name} can't be shown in a text. Use PNG, JPEG, WebP, AVIF, GIF, SVG, MP4, WebM, MOV or HTML.`);
  }
  const path = isMedia ? await freePath(db, name) : folder + name;
  checkPath(path);
  if (!isMedia && kindOf(path) !== "file") throw new Problem("Create a note and paste the text into it.");
  if (!/\.[a-z\d]+$/i.test(name)) throw new Problem("The file needs an extension, such as .png");
  if (!size) throw new Problem(`${name} is empty.`);
  if (size > files.largest) throw new Problem(`${name} is too large. This site takes files up to ${formatLimit(files.largest)}.`);
  if (isMedia) return { path };
  await mustHaveParent(db, path);
  const existing = await findEntryByPath(db, path);
  if (existing) mustChange(person, existing);
  return { path, existing };
}

/** Puts a stored file in the tree. One with the same name goes to the trash. */
async function place(
  { db }: Platform,
  person: Person,
  { path, existing }: Awaited<ReturnType<typeof check>>,
  file: Size & { id: string; size: number; mime: string },
) {
  const fresh = newEntry(person.name, path, "");
  const row = {
    ...fresh,
    // Visitors get media with the first published text that uses it; see tree.ts. Anything else is
    // a draft at first, like a note. In place of what they can see already, it can't be missing.
    published: fresh.kind === "media" || (existing?.published ?? false),
    ...file,
  };
  await write(
    db,
    [
      ...(existing ? [db.update(entry).set({ deletedAt: Date.now() }).where(eq(entry.id, existing.id))] : []),
      db.insert(entry).values(row),
      // Links to the old one lead to the new one, also those from before a move.
      ...(existing ? [db.update(moved).set({ entryId: row.id }).where(eq(moved.entryId, existing.id))] : []),
    ],
    `${row.url} is already taken.`,
  );
  return row.url;
}

/** Browsers measure videos, because servers can't without extra tools. */
const checkSize = (name: string, { width, height }: Size): Size =>
  VIDEO.test(name) && Number.isInteger(width) && Number.isInteger(height) && Number(width) > 0 && Number(height) > 0 ? { width, height } : {};

/** Adds a file that fits in one request. */
export async function addFile(platform: Platform, person: Person, about: Omit<About, "size">, data: ArrayBuffer) {
  const { name, type } = about;
  const size = data.byteLength;
  const checked = await check(platform, person, { ...about, size });
  const file = {
    // A new id for every upload, so that a stored file never changes.
    id: crypto.randomUUID(),
    size,
    mime: type || "application/octet-stream",
    ...(IMAGE.test(name) ? measure(name, data) : checkSize(name, about)),
  };
  await platform.files.put(file.id, data, file.mime);
  return place(platform, person, checked, file);
}

/** Starts an upload in pieces. */
export async function startUpload(platform: Platform, person: Person, about: About) {
  const { db, files } = platform;
  const { name, size, type } = about;
  if (!Number.isSafeInteger(size)) throw new Problem("The size of the file is missing.");
  const { path } = await check(platform, person, about);
  if (!files.pieces) throw new Problem(`${name} is too large.`);
  for (const old of await db
    .select()
    .from(upload)
    .where(lt(upload.startedAt, Date.now() - DAY))) {
    await files.pieces.abort(old.id, old.storageId).catch(() => {});
    await db.delete(upload).where(eq(upload.id, old.id));
  }
  const id = crypto.randomUUID();
  const mime = type || "application/octet-stream";
  const storageId = await files.pieces.start(id, mime, size);
  await db.insert(upload).values({ id, path, mime, size, ...checkSize(name, about), storageId, userId: person.id, startedAt: Date.now() });
  return { id, part: files.part };
}

async function findUpload({ db, files }: Platform, person: Person, id: string) {
  const [found] = await db
    .select()
    .from(upload)
    .where(and(eq(upload.id, id), eq(upload.userId, person.id)));
  if (!found || !files.pieces) throw new Problem("This upload was not finished in time. Start it again.");
  return { found, pieces: files.pieces, part: files.part, count: Math.ceil(found.size / files.part) };
}

export async function addPiece(platform: Platform, person: Person, id: string, number: number, data: ArrayBuffer) {
  const { found, pieces, part, count } = await findUpload(platform, person, id);
  const expected = number === count ? found.size - (count - 1) * part : part;
  if (!Number.isInteger(number) || number < 1 || number > count || data.byteLength !== expected) {
    throw new Problem("A piece of the file arrived damaged. Start the upload again.");
  }
  if (number === 1 && IMAGE.test(found.path)) {
    await platform.db.update(upload).set(measure(found.path, data)).where(eq(upload.id, id));
  }
  return pieces.put(id, found.storageId, number, data);
}

export async function finishUpload(platform: Platform, person: Person, id: string, tags: string[]) {
  const { found, pieces, count } = await findUpload(platform, person, id);
  if (tags.length !== count || tags.some((tag) => typeof tag !== "string")) {
    throw new Problem("Some pieces of the file are missing. Start the upload again.");
  }
  const at = found.path.lastIndexOf("/") + 1;
  const about = { folder: found.path.slice(0, at), name: found.path.slice(at), type: found.mime, size: found.size };
  // Checked again, because the tree may have changed during a long upload.
  const checked = await check(platform, person, about);
  await pieces.finish(id, found.storageId, tags);
  const { size, mime, width, height } = found;
  const url = await place(platform, person, checked, { id, size, mime, width, height });
  await platform.db.delete(upload).where(eq(upload.id, id));
  return url;
}

export async function cancelUpload(platform: Platform, person: Person, id: string) {
  const { found, pieces } = await findUpload(platform, person, id);
  await pieces.abort(id, found.storageId);
  await platform.db.delete(upload).where(eq(upload.id, id));
}
