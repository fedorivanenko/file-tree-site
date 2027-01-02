// Images, videos, sounds and HTML files that belong to texts. They are stored like files, but have
// no place in the tree: the gallery in the editor is where people find them.
import { and, desc, eq } from "drizzle-orm";
import { canChange, type Person } from "../auth/roles.ts";
import { Problem } from "../db/problem.ts";
import { entry, setting } from "../db/schema.ts";
import type { Db, Platform } from "../platform/types.ts";
import { siteMetadata } from "./metadata.ts";
import { MEDIA, nameOf } from "./paths.ts";
import { isLive, write } from "./store.ts";
import { findOriginal, getSettings, usesOf } from "./tree.ts";

export type Medium = {
  id: string;
  /** What to write in a text. */
  url: string;
  name: string;
  size: number;
  width: number | null;
  height: number | null;
  /** Paths of the texts that show or link it, drafts included. */
  usedIn: string[];
  /** Whether links to the site show it elsewhere. */
  isSocial: boolean;
};

/** Turns any file name into one that is easy to write in a text. */
function tidy(name: string) {
  const [, base, extension] = /^(.*?)(\.[^.]*)?$/s.exec(name.normalize("NFC")) as RegExpExecArray;
  const clean = base
    .replace(/[^\p{L}\p{N}_]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return [clean || "file", (extension ?? "").toLowerCase()] as const;
}

/**
 * A path that was never used, so that an old text can't show the wrong picture.
 * That includes the trash, from where everything can come back.
 */
export async function freePath(db: Db, name: string) {
  const [base, extension] = tidy(name);
  const rows = await db.select({ path: entry.path }).from(entry).where(eq(entry.kind, "media"));
  const taken = new Set(rows.map(({ path }) => path.toLowerCase()));
  let path = `${MEDIA}${base}${extension}`;
  for (let count = 2; taken.has(path.toLowerCase()); count++) path = `${MEDIA}${base}-${count}${extension}`;
  return path;
}

/** The newest first. */
export async function listMedia({ db }: Platform): Promise<Medium[]> {
  const uses = await usesOf(db);
  const social = siteMetadata(await getSettings(db)).image;
  const rows = await db
    .select()
    .from(entry)
    .where(and(eq(entry.kind, "media"), isLive))
    .orderBy(desc(entry.updatedAt), entry.path);
  return rows.map(({ id, path, url, size, width, height }) => ({
    id,
    url: `/${path}`,
    name: nameOf(path),
    size,
    width,
    height,
    usedIn: [...(uses.get(id) ?? [])].sort(),
    isSocial: url === social,
  }));
}

/** Moves it to the trash. Texts that show it get a mark where it was. */
export async function removeMedium({ db }: Platform, person: Person, id: string) {
  const [item] = await db
    .select()
    .from(entry)
    .where(and(eq(entry.id, id), eq(entry.kind, "media"), isLive));
  if (!item) throw new Problem("This no longer exists. Open the gallery again.");
  const published = (await findOriginal(db, "public", item.url)) !== undefined;
  if (!canChange(person.role, { published })) throw new Problem("Visitors can see this. Ask an editor to delete it.");
  await write(db, [
    db.update(entry).set({ deletedAt: Date.now() }).where(eq(entry.id, id)),
    // Links to the site would show nothing.
    db
      .update(setting)
      .set({ value: "" })
      .where(and(eq(setting.key, "meta.image"), eq(setting.value, item.url))),
  ]);
}
