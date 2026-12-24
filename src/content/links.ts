// What links and images point to. The database keeps the id of the entry, so that
// nothing breaks when a text or its target moves: "entry:<id>/notes/cat.png". The
// address after the id is from when it was written, and counts once the entry is
// gone, for example after someone uploaded a new file in its place.
// Everyone else, also the editor and exported files, only sees addresses.
import { Problem } from "../db/problem.ts";
import { type Document, readDocument, type Text, toDocument, writeDocument } from "./document.ts";
import { encodePath, isPlain, parentOf } from "./paths.ts";

const PINNED = /^entry:([\w-]+)(\/[^#]*)/;

type Item = { id: string; path: string; url: string };
export type Found<T> = { url: string; raw: string; item?: T };
/** `path` is that of the text that has the link. */
export type Find<T> = (path: string, href: string) => Found<T> | undefined;

/** Links as people read them. */
export const readable = (href: string) => href.replace(PINNED, "$2");

export const rawOf = ({ path }: { path: string }) => `/${encodePath(path)}`;

/**
 * `targets` has everything that can be shown, by its address, and `isHidden` knows
 * the ids of what exists but can't be: a link to that must not lead to something else.
 */
export function createFind<T extends Item>(targets: Map<string, T>, byId: Map<string, T>, isHidden: (id: string) => boolean): Find<T> {
  return (path, href) => {
    const [, id] = PINNED.exec(href) ?? [];
    if (id && !byId.has(id) && isHidden(id)) return undefined;
    const known = id && byId.get(id);
    if (known) return { url: known.url, raw: rawOf(known), item: known };
    const address = readable(href);
    // Links are relative to the folder that a text is in, as they would be on disk.
    const folder = path.endsWith("/") ? path : parentOf(path);
    if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(address) || !URL.canParse(address, "http://site")) return undefined;
    const { pathname } = new URL(address, `http://site/${encodePath(folder)}`);
    if (pathname === "/" || pathname === "/feed.xml") return { url: pathname, raw: pathname };
    // Names of notes work with and without the slash that their addresses have.
    const item = targets.get(pathname) ?? targets.get(`${pathname}/`) ?? targets.get(pathname.replace(/\/$/, ""));
    return item && { url: item.url, raw: rawOf(item), item };
  };
}

/** Changes every link and image, wherever it is. */
function mapLinks<T>(value: T, change: (href: string) => string): T {
  if (Array.isArray(value)) return value.map((each) => mapLinks(each, change)) as T;
  if (!value || typeof value !== "object") return value;
  const { _type } = value as { _type?: unknown };
  const field = _type === "link" ? "href" : _type === "image" ? "src" : null;
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [key, key === field && typeof each === "string" ? change(each) : mapLinks(each, change)]),
  ) as T;
}

type Part = Document | Document["attributes"];

const rewrite = <T extends Part>(find: Find<Item>, path: string, part: T, write: (found: Found<Item>) => string) =>
  mapLinks(part, (href) => {
    const [, address, hash] = /^([^#]*)(.*)$/s.exec(href) as RegExpExecArray;
    // Nothing here, or something that would be lost.
    if (!address || address.includes("?")) return href;
    const found = find(path, address);
    return found ? write(found) + hash : readable(href);
  });

/** Links with the addresses of today. */
export const openLinks = <T extends Part>(find: Find<Item>, path: string, part: T) => rewrite(find, path, part, ({ raw }) => raw);

/** A text in the form that the database keeps. */
export function store(find: Find<Item>, path: string, text: Text) {
  if (isPlain(path)) {
    if (typeof text !== "string") throw new Problem("This text can't be read.");
    return text;
  }
  return writeDocument(rewrite(find, path, toDocument(text), ({ raw, item }) => (item ? `entry:${item.id}${raw}` : raw)));
}

/** The opposite of `store`: a text as people edit and export it. */
export const open = (find: Find<Item>, path: string, stored: string): Text =>
  isPlain(path) ? stored : openLinks(find, path, readDocument(stored));
