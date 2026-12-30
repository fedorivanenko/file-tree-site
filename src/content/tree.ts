import { visibleAttribute, siteMetadata, type Metadata } from "./metadata.ts";
// Reads the entries from the database and turns them into what a page shows.
import { type Attribute, type Block, type Document, readDocument, splitTitle, textOf } from "./document.ts";
import { createFind, type Find, open, rawOf } from "./links.ts";
import { createRenderer, escape, passagesOf, renderMedia, type Resolve } from "./render.ts";
import { encodePath, IMAGE, nameOf, PAGE, parentOf, urlOf, VIDEO } from "./paths.ts";
import type { Db } from "../platform/types.ts";
import { entry, moved } from "../db/schema.ts";
import { isLive, sizeOf } from "./store.ts";
import { readSettings } from "../db/settings.ts";

/** Content contract. Persistence can carry additional columns without changing callers. */
export type Entry = {
  id: string;
  path: string;
  url: string;
  kind: import("./paths.ts").Kind;
  source: string;
  draft: string | null;
  draftAt: number | null;
  draftBy: string | null;
  edits: number;
  published: boolean;
  removing: boolean;
  version: number;
  indexed: number;
  size: number;
  mime: string | null;
  width: number | null;
  height: number | null;
  updatedAt: number;
  updatedBy: string;
  deletedAt: number | null;
};

type Common = {
  id: string;
  kind: "folder" | "note" | "image" | "video" | "page" | "file";
  path: string;
  url: string;
  /** The address of the original file. Folders and notes have none. */
  raw: string | null;
  /** The address of the folder around it. */
  parent: string;
  depth: number;
  name: string;
  title: string;
  summary: string;
  pageMeta?: Pick<Metadata, "title" | "description">;
  /** What the last column shows: a date or a size. */
  detail: string;
  /** Label and HTML. */
  metadata: [string, string][];
  passages?: string[];
  html: string;
};

/** What only people who edit get to know. */
export type State = {
  published: boolean;
  /** Whether there is a draft that visitors can't see. */
  edited: boolean;
  /** Deleted, which visitors don't see yet. */
  removing: boolean;
  /** Counts the saves of the draft; see changes.ts. */
  edits: number;
  /** The text as it is written, with its attributes. Files have none, nor do texts that can't be read. */
  text: Document | null;
};
/** The types can't be mixed up, so a draft can't end up in what visitors get. */
export type PublicNode = Common & { state?: undefined };
export type EditorNode = Common & { state: State };
export type Node = PublicNode | EditorNode;

export type Site<N extends Node = Node> = {
  meta?: Metadata;
  name: string;
  /** The domain search engines should use, if one is set. */
  domain: string | null;
  root: N;
  /** Everything below the root, each folder followed by its contents. What nobody can edit is public. */
  nodes: (N | PublicNode)[];
};

/** `targets` is everything that has an address, by that address, also what has no row. */
type Built<N extends Node = Node> = {
  site: Site<N>;
  targets: Map<string, Entry>;
  find: Find<Entry>;
  /** Paths of the texts that show or link an entry, by its id. */
  uses: Map<string, Set<string>>;
  /** Old addresses, and where the entries are now. */
  moved: Map<string, string>;
};
type Moved = typeof moved.$inferSelect;
/** What visitors get, the same with all drafts, or what they would get if every edit was published. */
type Sites = { public: Built<PublicNode>; drafts: Built<EditorNode>; preview: Built<PublicNode> };
export type Version = keyof Sites;
type Snapshot = { draftRevision: string; revision: string; entries: Entry[]; moved: Moved[]; settings: Map<string, string>; sites: Partial<Sites> };
const snapshots = new WeakMap<Db, Snapshot>();

/** All entries and settings, read again only after something was written. */
async function snapshot(db: Db): Promise<Snapshot> {
  const settings = await readSettings(db);
  const revision = settings.get("revision") ?? "0";
  const known = snapshots.get(db);
  const draftRevision = settings.get("draftRevision") ?? "0";
  if (known?.revision === revision && known.draftRevision === draftRevision) return known;
  const entries = await db.select().from(entry).where(isLive);
  const reusable = known?.revision === revision ? known : null;
  const fresh: Snapshot = {
    draftRevision,
    revision,
    entries,
    moved: reusable?.moved ?? (await db.select().from(moved)),
    settings,
    sites: { public: reusable?.sites.public },
  };
  snapshots.set(db, fresh);
  return fresh;
}

export const getRevision = async (db: Db) => (await snapshot(db)).revision;
export const getSettings = async (db: Db): Promise<ReadonlyMap<string, string>> => (await snapshot(db)).settings;
export const findEntryByPath = async (db: Db, path: string) => (await snapshot(db)).entries.find((item) => item.path === path);

const withText = (item: Entry, text: string | null | undefined): Entry => (text == null ? item : { ...item, source: text, size: sizeOf(text) });

const withDrafts = (entries: Entry[]) => entries.map((item) => withText(item, item.draft));

/** Without what goes to the trash once that is published. */
function withoutRemoved(entries: Entry[]) {
  const gone = entries.filter(({ removing }) => removing).map(({ path }) => path);
  return gone.length ? entries.filter(({ path }) => !gone.some((each) => path === each || (each.endsWith("/") && path.startsWith(each)))) : entries;
}

const makers: { [V in Version]: (snapshot: Snapshot) => Sites[V] } = {
  public: (snapshot) => buildSite<PublicNode>(snapshot, snapshot.entries, false, (node) => node),
  preview: (snapshot) => buildSite<PublicNode>(snapshot, withDrafts(withoutRemoved(snapshot.entries)), false, (node) => node),
  drafts: (snapshot) => buildSite<EditorNode>(snapshot, withDrafts(snapshot.entries), true, (node, state) => ({ ...node, state: state() })),
};

async function build<V extends Version>(db: Db, version: V): Promise<Sites[V]> {
  const now = await snapshot(db);
  const known: Partial<Sites>[V] = now.sites[version];
  if (known) return known;
  const made = makers[version](now);
  now.sites[version] = made;
  return made;
}

export const loadSite = async <V extends Version>(db: Db, version: V): Promise<Sites[V]["site"]> => (await build(db, version)).site;

/** Where something is now that was at this address before. */
export const findMoved = async (db: Db, version: Version, url: string) => (await build(db, version)).moved.get(url);

/** The entry whose original file is at this address. */
export async function findOriginal(db: Db, version: Version, raw: string) {
  const id = (await build(db, version)).targets.get(raw)?.id;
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

function openSafely(find: Find<Entry>, { path, kind, source }: Entry): Document | null {
  if (kind !== "folder" && kind !== "note") return null;
  try {
    return open(find, path, source);
  } catch {
    return null;
  }
}

export function describe({ path, kind, source }: Pick<Entry, "path" | "kind" | "source">) {
  const name = nameOf(path).replace(/\/$/, "");
  if (kind === "file" || kind === "media") return { title: name, attributes: [] as Attribute[], content: [] as Block[] };
  const { attributes, content } = readSafely(source);
  const [heading] = kind === "folder" ? splitTitle(content).title : content.filter(({ style }) => style === "h1");
  return { title: (heading && textOf(heading)) || name || "Untitled", attributes, content: kind === "folder" ? splitTitle(content).rest : content };
}

export const passagesOfEntry = (row: Entry) => (row.kind === "file" ? [] : passagesOf(describe(row)));

/** Folders first, then dated names newest first, then everything else by name. */
function compare(a: Entry, b: Entry) {
  const dated = (item: Entry) => Number(/^\d{4}-/.test(nameOf(item.path)));
  const order = nameOf(a.path).localeCompare(nameOf(b.path), "en");
  return Number(b.kind === "folder") - Number(a.kind === "folder") || dated(b) - dated(a) || (dated(a) ? -order : order);
}

// Retain search text for the lifetime of its rendered node, outside page and patch JSON.
const plain = new WeakMap<Node, string[]>();
export const searchable = <T extends Node>(node: T) => ({ ...node, passages: plain.get(node) ?? [] });
const labelOf = (name: string) => name[0].toUpperCase() + name.slice(1).replaceAll("-", " ");

const toTarget = (item: Entry) => ({ ...item, raw: rawOf(item) });

/** Finds what links in texts point to, drafts included. */
export const finder = async (db: Db): Promise<Find<Entry>> => (await build(db, "drafts")).find;

/** Any version of a text with its attributes, for people who are logged in. */
export async function renderVersion(db: Db, path: string, source: string) {
  const find = await finder(db);
  const { attributes, content } = readDocument(source);
  const render = createRenderer((href) => find(path, href));
  const lines = attributes.filter(([name]) => name).map(([name, value]) => `<div><dt>${escape(labelOf(name))}</dt><dd>${render.line(value)}</dd></div>`);
  return (lines.length ? `<dl class="metadata">${lines.join("")}</dl>` : "") + render.text(content);
}

/** `finish` decides what a node has beyond what visitors may know. */
function buildSite<N extends Node>(
  { settings, moved: before }: Snapshot,
  entries: Entry[],
  withDrafts: boolean,
  finish: (node: Common, state: () => State) => N,
): Built<N> {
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
  const targets = new Map([...visible.map(({ item }) => item), ...media].map((item) => [rawOf(item), item]));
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
  const all = new Set(entries.map(({ id }) => id));
  const find = createFind(targets, byId, (id) => all.has(id));
  const resolver =
    (user: string): Resolve =>
    (href, use) => {
      const found = find(user, href);
      if (!found?.item) return found;
      const { item } = found;
      uses.set(item.id, (uses.get(item.id) ?? new Set()).add(user));
      if (use === "embed") embedded.add(item.id);
      return toTarget(item);
    };

  const toNode = (item: Entry, depth: number): N => {
    const { title, attributes, content } = described.get(item) ?? describe(item);
    const {
      summary = "",
      date,
      "meta.title": pageTitle = "",
      "meta.description": description = "",
    } = Object.fromEntries(attributes.map(([key, value]) => [key, textOf(value)]));
    const media = item.kind !== "file" ? null : IMAGE.test(item.path) ? "image" : VIDEO.test(item.path) ? "video" : PAGE.test(item.path) ? "page" : null;
    const render = createRenderer(resolver(item.path));
    const html = media
      ? renderMedia(toTarget(item), title)
      : // Only the front page has no row for its title.
        (item.path ? "" : `<h1>${escape(title)}</h1>`) + render.text(content);
    const node: Common = {
      id: item.id,
      kind: media ?? (item.kind as "folder" | "note" | "file"),
      path: item.path,
      url: item.url,
      raw: item.kind === "folder" || item.kind === "note" ? null : `/${encodePath(item.path)}`,
      parent: `/${encodePath(parentOf(item.path))}`,
      depth,
      name: nameOf(item.path),
      title,
      summary,
      ...(pageTitle || description ? { pageMeta: { title: pageTitle, description } } : {}),
      detail: date ?? (item.kind === "folder" ? "" : formatSize(item.size)),
      metadata: attributes.filter(visibleAttribute).map(([key, value]) => [labelOf(key), render.line(value)]),
      html,
    };
    const completed = finish(node, () => ({
      published: item.published,
      edited: item.draft !== null,
      removing: item.removing,
      edits: item.edits,
      text: openSafely(find, item),
    }));
    if (!withDrafts)
      plain.set(
        completed,
        [...attributes.filter(visibleAttribute).map(([key, value]) => labelOf(key) + " " + textOf(value)), ...content.map(textOf)].filter((line) =>
          line.trim(),
        ),
      );
    return completed;
  };

  const top = entries.find(({ path }) => path === "");
  if (!top) throw new Error("The database is empty. Run: pnpm site setup");
  const root = toNode(top, -1);
  const rows = visible.map(({ item, depth }) => toNode(item, depth));
  const nodes: (N | PublicNode)[] = withDrafts ? rows : withoutEmbedded(rows, embedded);
  if (nodes.some(isDated)) {
    nodes.push({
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
      html: "",
    });
  }
  // Visitors can open a picture once a text with it is published, not before.
  if (!withDrafts) for (const { id, url } of media) if (!uses.has(id)) targets.delete(url);
  return { find, uses, moved, site: { meta: siteMetadata(settings), name: root.title, domain: settings.get("domain") ?? null, root, nodes }, targets };
}

/**
 * A file that a note shows is a part of that note, so visitors get no row for it,
 * nor for a folder that has nothing else. Editors keep the rows to manage them.
 */
function withoutEmbedded<N extends Node>(nodes: N[], embedded: Set<string>) {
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

const isDated = (node: Node) => node.state?.published !== false && /^\d{4}-\d{2}-\d{2}$/.test(node.detail);

const escapeXml = (text: string) => text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char] as string);

/** Every page with a text of its own. */
export async function renderSitemap(db: Db, origin: string) {
  const { root, nodes } = await loadSite(db, "public");
  const changed = new Map((await snapshot(db)).entries.map(({ id, updatedAt }) => [id, updatedAt]));
  const pages = [root, ...nodes]
    .filter(({ kind }) => kind === "folder" || kind === "note")
    .map(({ id, url }) => {
      const date = new Date(changed.get(id) ?? 0).toISOString().slice(0, 10);
      return `<url><loc>${escapeXml(origin + url)}</loc><lastmod>${date}</lastmod></url>`;
    });
  return `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.join("\n")}
</urlset>
`;
}

export function renderFeed({ name, root, nodes }: Site, origin: string) {
  const text = escapeXml;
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
