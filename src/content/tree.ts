// Reads the entries from the database and turns them into what a page shows.
import { isNull } from "drizzle-orm";
import { type Attribute, type Block, type Document, readDocument, textOf } from "./document.ts";
import { createRenderer, escape, passagesOf, renderMedia, renderText, type Resolve } from "./render.ts";
import { encodePath, IMAGE, isPlain, nameOf, parentOf, urlOf, VIDEO } from "./paths.ts";
import type { Db } from "../platform/types.ts";
import { entry, moved } from "../db/schema.ts";
import { readSettings } from "../db/settings.ts";

export type Entry = typeof entry.$inferSelect;

export type Node = {
  id: string;
  kind: "folder" | "note" | "image" | "video" | "file";
  path: string;
  url: string;
  /** The address of the original file. Folders and notes have none, but plain texts do. */
  raw: string | null;
  /** The address of the folder around it. */
  parent: string;
  depth: number;
  name: string;
  title: string;
  summary: string;
  /** What the last column shows: a date or a size. */
  detail: string;
  /** Label and HTML. */
  metadata: [string, string][];
  /** The same as they are written, only for people who are logged in. */
  attributes: Attribute[];
  html: string;
  published: boolean;
  /** Whether there is a draft that visitors can't see. Never set in what visitors get. */
  edited: boolean;
  /** Counts the saves of the draft; see changes.ts. */
  edits: number;
};

export type Site = {
  name: string;
  /** The domain search engines should use, if one is set. */
  domain: string | null;
  root: Node;
  /** Everything below the root, each folder followed by its contents. */
  nodes: Node[];
};

/** `targets` is everything that has an address, by that address, also what has no row. */
type Built = {
  site: Site;
  targets: Map<string, Entry>;
  /** Paths of the texts that show or link an entry, by its id. */
  uses: Map<string, Set<string>>;
  /** Old addresses, and where the entries are now. */
  moved: Map<string, string>;
};
type Moved = typeof moved.$inferSelect;
/** What visitors get, the same with all drafts, or what they would get if every edit was published. */
type Version = "public" | "drafts" | "preview";
type Snapshot = { revision: string; entries: Entry[]; moved: Moved[]; settings: Map<string, string>; sites: Map<Version, Built> };
const snapshots = new WeakMap<Db, Snapshot>();

/** All entries and settings, read again only after something was written. */
export async function snapshot(db: Db): Promise<Snapshot> {
  const settings = await readSettings(db);
  const revision = settings.get("revision") ?? "0";
  const known = snapshots.get(db);
  if (known?.revision === revision) return known;
  const entries = await db.select().from(entry).where(isNull(entry.deletedAt));
  const fresh = { revision, entries, moved: await db.select().from(moved), settings, sites: new Map() };
  snapshots.set(db, fresh);
  return fresh;
}

const withText = (item: Entry, text: string | null | undefined): Entry =>
  text == null ? item : { ...item, source: text, size: sizeOf(text) };

async function build(db: Db, version: Version) {
  const { sites, entries, moved, settings } = await snapshot(db);
  let built = sites.get(version);
  if (!built) {
    const shown = version === "public" ? entries : entries.map((item) => withText(item, item.draft));
    built = buildSite(shown, version === "drafts", settings.get("domain") ?? null, moved);
    sites.set(version, built);
  }
  return built;
}

const versionFor = (withDrafts: boolean): Version => (withDrafts ? "drafts" : "public");

export const loadSite = async (db: Db, withDrafts: boolean) => (await build(db, versionFor(withDrafts))).site;

/** What visitors would see if all drafts of published entries were published now. */
export const previewSite = async (db: Db) => (await build(db, "preview")).site;

/** Where something is now that was at this address before. */
export const findMoved = async (db: Db, withDrafts: boolean, url: string) => (await build(db, versionFor(withDrafts))).moved.get(url);

/** The entry whose original file is at this address. */
export async function findOriginal(db: Db, withDrafts: boolean, raw: string) {
  const id = (await build(db, versionFor(withDrafts))).targets.get(raw)?.id;
  return (await snapshot(db)).entries.find((item) => item.id === id);
}

function formatSize(bytes: number) {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
  return bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)} kB`;
}

/** Which texts show or link what, in what visitors get and in the drafts. */
export async function usesOf(db: Db) {
  const uses = new Map<string, Set<string>>();
  for (const version of ["drafts", "public"] as const) {
    for (const [id, paths] of (await build(db, version)).uses) {
      uses.set(id, new Set([...(uses.get(id) ?? []), ...paths]));
    }
  }
  return uses;
}

/** Where to send visitors who open the address of a file that has no row. */
export async function findRowless(db: Db, url: string) {
  const { site, targets } = await build(db, "public");
  if (site.nodes.some((node) => node.url === url)) return undefined;
  for (const [raw, item] of targets) if (item.kind === "file" && item.url === url) return raw;
}

/** A note that can't be read any more must not take the whole site down. */
function readSafely(source: string): Document {
  try {
    return readDocument(source);
  } catch {
    return { attributes: [], content: [] };
  }
}

/** `text` is what plain text files have instead of the rest. */
export function describe({ path, kind, source }: Pick<Entry, "path" | "kind" | "source">) {
  const name = nameOf(path).replace(/\/$/, "");
  const isText = kind === "note" && isPlain(path);
  if (isText || kind === "file" || kind === "media") return { title: name, attributes: [] as Attribute[], content: [] as Block[], text: isText ? source : null };
  const { attributes, content } = readSafely(source);
  const heading = kind === "folder" ? content.slice(0, 1).find(isTitle) : content.find(isTitle);
  // A folder shows its title in its row.
  return { title: (heading && textOf(heading)) || name || "Untitled", attributes, content: heading && kind === "folder" ? content.slice(1) : content, text: null };
}

const isTitle = ({ style }: Block) => style === "h1";

export const sizeOf = (source: string) => new TextEncoder().encode(source).length;

export const passagesOfEntry = (row: Entry) => (row.kind === "file" ? [] : passagesOf(describe(row)));

/** Folders first, then dated names newest first, then everything else by name. */
function compare(a: Entry, b: Entry) {
  const dated = (item: Entry) => Number(/^\d{4}-/.test(nameOf(item.path)));
  const order = nameOf(a.path).localeCompare(nameOf(b.path), "en");
  return (
    Number(b.kind === "folder") - Number(a.kind === "folder") ||
    dated(b) - dated(a) ||
    (dated(a) ? -order : order)
  );
}

const labelOf = (name: string) => name[0].toUpperCase() + name.slice(1).replaceAll("-", " ");

const toTarget = (item: Entry) => ({ ...item, raw: `/${encodePath(item.path)}` });

/** Links are relative to the folder that a text is in, as they would be on disk. */
function findTarget(targets: Map<string, Entry>, folder: string, href: string, onFound?: (item: Entry) => void) {
  if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(href) || !URL.canParse(href, "http://site")) return undefined;
  const { pathname } = new URL(href, `http://site/${encodePath(folder)}`);
  if (pathname === "/") return { url: "/", raw: "/" };
  if (pathname === "/feed.xml") return { url: pathname, raw: pathname };
  // Names of notes work with and without the slash that their addresses have.
  const item = targets.get(pathname) ?? targets.get(`${pathname}/`) ?? targets.get(pathname.replace(/\/$/, ""));
  if (item) onFound?.(item);
  return item && toTarget(item);
}

/** Any version of a text with its attributes, for people who are logged in. */
export async function renderVersion(db: Db, path: string, source: string) {
  if (isPlain(path)) return renderText(source);
  const { targets } = await build(db, "drafts");
  const { attributes, content } = readDocument(source);
  const render = createRenderer((href) => findTarget(targets, path.endsWith("/") ? path : parentOf(path), href));
  const lines = attributes.filter(([name]) => name).map(([name, value]) => `<div><dt>${escape(labelOf(name))}</dt><dd>${render.line(value)}</dd></div>`);
  return (lines.length ? `<dl class="metadata">${lines.join("")}</dl>` : "") + render.text(content);
}

export function buildSite(entries: Entry[], withDrafts: boolean, domain: string | null, before: Moved[] = []): Built {
  const contents = new Map<string, Entry[]>();
  for (const item of entries) {
    if (item.path === "" || item.kind === "media" || !(withDrafts || item.published)) continue;
    const siblings = contents.get(parentOf(item.path));
    if (siblings) siblings.push(item);
    else contents.set(parentOf(item.path), [item]);
  }

  const visible: { item: Entry; depth: number }[] = [];
  const described = new Map(entries.map((item) => [item, describe(item)]));
  const collect = (folder: string, depth: number) => {
    for (const item of (contents.get(folder) ?? []).sort(compare)) {
      const at = visible.push({ item, depth });
      if (item.kind !== "folder") continue;
      collect(item.path, depth + 1);
      // A folder whose contents are all hidden has nothing left to show.
      const isEmpty = visible.length === at && !described.get(item)?.content.length;
      if (isEmpty && !withDrafts) visible.pop();
    }
  };
  collect("", 0);

  const media = entries.filter(({ kind }) => kind === "media");
  const targets = new Map([...visible.map(({ item }) => item), ...media].map((item) => [`/${encodePath(item.path)}`, item]));
  // Something newer can be at an old address, and comes first.
  const byId = new Map([...targets.values()].map((item) => [item.id, item]));
  const urls = new Set([...targets.values()].map(({ url }) => url));
  const moved: Built["moved"] = new Map();
  for (const { path, entryId } of before) {
    const item = byId.get(entryId);
    if (!item) continue;
    const [raw, url] = [`/${encodePath(path)}`, urlOf(path)];
    if (!targets.has(raw)) targets.set(raw, item);
    if (!urls.has(url)) moved.set(url, item.url);
  }
  const embedded = new Set<string>();
  const uses: Built["uses"] = new Map();
  const resolver =
    (user: string, folder: string): Resolve =>
    (href, use) =>
      findTarget(targets, folder, href, (item) => {
        uses.set(item.id, (uses.get(item.id) ?? new Set()).add(user));
        if (use === "embed") embedded.add(item.id);
      });

  const toNode = (item: Entry, depth: number): Node => {
    const { title, attributes, content, text } = described.get(item) ?? describe(item);
    const { summary = "", date } = Object.fromEntries(attributes.map(([key, value]) => [key, textOf(value)]));
    const media = item.kind !== "file" ? null : IMAGE.test(item.path) ? "image" : VIDEO.test(item.path) ? "video" : null;
    const render = createRenderer(resolver(item.path, item.kind === "folder" ? item.path : parentOf(item.path)));
    const html = media
      ? renderMedia(toTarget(item), title)
      : text !== null
        ? renderText(text)
        : render.text(content);
    return {
      id: item.id,
      kind: media ?? (item.kind as Exclude<Entry["kind"], "media">),
      path: item.path,
      url: item.url,
      raw: item.kind === "folder" || (item.kind === "note" && text === null) ? null : `/${encodePath(item.path)}`,
      parent: `/${encodePath(parentOf(item.path))}`,
      depth,
      name: nameOf(item.path),
      title,
      summary,
      detail: date ?? (item.kind === "folder" ? "" : formatSize(item.size)),
      metadata: attributes
        .filter(([key]) => key && key !== "summary")
        .map(([key, value]) => [labelOf(key), render.line(value)]),
      attributes: withDrafts ? attributes : [],
      html,
      published: item.published,
      edited: withDrafts && item.draft !== null,
      edits: withDrafts ? item.edits : 0,
    };
  };

  const top = entries.find(({ path }) => path === "");
  if (!top) throw new Error("The database is empty. Run: pnpm site setup");
  const root = toNode(top, -1);
  const all = visible.map(({ item, depth }) => toNode(item, depth));
  const nodes = withDrafts ? all : withoutEmbedded(all, embedded);
  if (nodes.some(isDated)) {
    nodes.push({
      ...root,
      id: "feed",
      kind: "file",
      path: "feed.xml",
      url: "/feed.xml",
      raw: "/feed.xml",
      parent: "/",
      depth: 0,
      name: "feed.xml",
      title: "feed.xml",
      summary: "RSS feed of dated notes",
      detail: "",
      metadata: [],
      attributes: [],
      html: "",
    });
  }
  // Visitors can open a picture once a text with it is published, not before.
  if (!withDrafts) for (const { id, url } of media) if (!uses.has(id)) targets.delete(url);
  return { uses, moved, site: { name: root.title, domain, root, nodes }, targets };
}

/**
 * A file that a note shows is a part of that note, so visitors get no row for it,
 * nor for a folder that has nothing else. Editors keep the rows to manage them.
 */
function withoutEmbedded(nodes: Node[], embedded: Set<string>) {
  const parents = new Set<string>();
  // Backwards, so that the contents of a folder come before the folder.
  return nodes
    .toReversed()
    .filter(({ id, kind, path, parent, html }) => {
      const isShown = kind === "folder" ? html !== "" || parents.has(`/${encodePath(path)}`) : kind === "note" || !embedded.has(id);
      if (isShown) parents.add(parent);
      return isShown;
    })
    .reverse();
}

const isDated = (node: Node) => node.published && /^\d{4}-\d{2}-\d{2}$/.test(node.detail);

export function renderFeed({ name, root, nodes }: Site, origin: string) {
  const text = (value: string) =>
    value.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char] as string);
  const items = nodes
    .filter(isDated)
    .sort((a, b) => b.detail.localeCompare(a.detail))
    .map(({ url, title, summary, detail }) => {
      const link = text(origin + url);
      return `<item><title>${text(title)}</title><link>${link}</link><guid>${link}</guid><pubDate>${new Date(`${detail}T00:00:00Z`).toUTCString()}</pubDate><description>${text(summary)}</description></item>`;
    });
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel><title>${text(name)}</title><link>${text(origin)}/</link><description>${text(root.summary)}</description>
${items.join("\n")}
</channel></rss>
`;
}
