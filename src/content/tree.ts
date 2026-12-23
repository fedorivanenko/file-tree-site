// Reads the entries from the database and turns them into what a page shows.
import { isNull } from "drizzle-orm";
import { createRenderer, passagesOf, renderMedia, renderText, type Resolve } from "./markdown.ts";
import { encodePath, IMAGE, nameOf, parentOf, VIDEO } from "./paths.ts";
import type { Db } from "../platform/types.ts";
import { entry } from "../db/schema.ts";
import { readSettings } from "../db/settings.ts";
import { type Meta, readSource } from "./source.ts";

export type Entry = typeof entry.$inferSelect;

export type Node = {
  id: string;
  kind: "folder" | "note" | "image" | "video" | "file";
  path: string;
  url: string;
  /** The address of the original file. Folders have none. */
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
  html: string;
  published: boolean;
};

export type Site = {
  name: string;
  /** The domain search engines should use, if one is set. */
  domain: string | null;
  root: Node;
  /** Everything below the root, each folder followed by its contents. */
  nodes: Node[];
};

type Snapshot = { revision: string; entries: Entry[]; settings: Map<string, string>; sites: Map<boolean, Site> };
const snapshots = new WeakMap<Db, Snapshot>();

/** All entries and settings, read again only after something was written. */
export async function snapshot(db: Db): Promise<Snapshot> {
  const settings = await readSettings(db);
  const revision = settings.get("revision") ?? "0";
  const known = snapshots.get(db);
  if (known?.revision === revision) return known;
  const entries = await db.select().from(entry).where(isNull(entry.deletedAt));
  const fresh = { revision, entries, settings, sites: new Map() };
  snapshots.set(db, fresh);
  return fresh;
}

export async function loadSite(db: Db, withDrafts: boolean) {
  const { sites, entries, settings } = await snapshot(db);
  let site = sites.get(withDrafts);
  if (!site) {
    site = buildSite(entries, withDrafts, settings.get("domain") ?? null);
    sites.set(withDrafts, site);
  }
  return site;
}

/**
 * What visitors would see if these texts were saved and published now.
 * `texts` are the unsaved ones, by entry id.
 */
export async function previewSite(db: Db, texts: Map<string, string>) {
  const { entries, settings } = await snapshot(db);
  const edited = entries.filter(({ id }) => texts.has(id)).map(({ path }) => path);
  const preview = entries.map((item) => {
    const source = texts.get(item.id);
    // A hidden folder would hide the text inside it.
    const isShown = item.published || edited.some((path) => path === item.path || (item.kind === "folder" && path.startsWith(item.path)));
    if (source === undefined) return { ...item, published: isShown };
    return { ...item, published: isShown, source, size: new TextEncoder().encode(source).length };
  });
  return buildSite(preview, false, settings.get("domain") ?? null);
}

function formatSize(bytes: number) {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
  return bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)} kB`;
}

/** A note that can't be read any more must not take the whole site down. */
function readSafely(source: string): { meta: Meta; body: string } {
  try {
    return readSource(source);
  } catch {
    return { meta: {}, body: source };
  }
}

export function describe({ path, kind, source }: Pick<Entry, "path" | "kind" | "source">) {
  const isText = path.endsWith(".txt");
  const { meta, body } = kind === "file" || isText ? { meta: {} as Meta, body: source } : readSafely(source);
  const name = nameOf(path).replace(/\/$/, "");
  if (kind !== "folder") {
    const title = isText ? name : (/^# (.+)$/m.exec(body)?.[1] ?? name);
    return { title, meta, body, isText };
  }
  const heading = /^\s*# (.+)(?:\r?\n|$)/.exec(body);
  return { title: heading?.[1] ?? (name || "Untitled"), meta, body: body.slice(heading?.[0].length ?? 0).trim(), isText };
}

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

export function buildSite(entries: Entry[], withDrafts: boolean, domain: string | null): Site {
  const contents = new Map<string, Entry[]>();
  for (const item of entries) {
    if (item.path === "" || !(withDrafts || item.published)) continue;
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
      const isEmpty = visible.length === at && !described.get(item)?.body;
      if (isEmpty && !withDrafts) visible.pop();
    }
  };
  collect("", 0);

  // Links are written relative to the file they are in, as they would be on disk.
  const targets = new Map(visible.map(({ item }) => [`/${encodePath(item.path)}`, item]));
  const toTarget = (item: Entry) => ({ ...item, raw: `/${encodePath(item.path)}` });
  const resolver =
    (folder: string): Resolve =>
    (href) => {
      if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(href) || !URL.canParse(href, "http://site")) return undefined;
      const { pathname } = new URL(href, `http://site/${encodePath(folder)}`);
      if (pathname === "/") return { url: "/", raw: "/" };
      if (pathname === "/feed.xml") return { url: pathname, raw: pathname };
      const item = targets.get(pathname) ?? targets.get(`${pathname}/`);
      return item && toTarget(item);
    };

  const toNode = (item: Entry, depth: number): Node => {
    const { title, meta, body, isText } = described.get(item) ?? describe(item);
    const { summary = "", ...fields } = meta;
    const media = item.kind !== "file" ? null : IMAGE.test(item.path) ? "image" : VIDEO.test(item.path) ? "video" : null;
    const marked = createRenderer(resolver(item.kind === "folder" ? item.path : parentOf(item.path)));
    const html = media
      ? renderMedia(toTarget(item), title)
      : isText
        ? renderText(body)
        : marked.parse(body, { async: false });
    return {
      id: item.id,
      kind: media ?? item.kind,
      path: item.path,
      url: item.url,
      raw: item.kind === "folder" ? null : `/${encodePath(item.path)}`,
      parent: `/${encodePath(parentOf(item.path))}`,
      depth,
      name: nameOf(item.path),
      title,
      summary,
      detail: meta.date ?? (item.kind === "folder" ? "" : formatSize(item.size)),
      metadata: Object.entries(fields).map(([key, value]) => [
        key[0].toUpperCase() + key.slice(1).replaceAll("-", " "),
        marked.parseInline(value, { async: false }),
      ]),
      html,
      published: item.published,
    };
  };

  const top = entries.find(({ path }) => path === "");
  if (!top) throw new Error("The database is empty. Run: pnpm site setup");
  const root = toNode(top, -1);
  const nodes = visible.map(({ item, depth }) => toNode(item, depth));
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
      html: "",
    });
  }
  return { name: root.title, domain, root, nodes };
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
