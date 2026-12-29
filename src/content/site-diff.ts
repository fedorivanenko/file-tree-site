// Finds out what a change did to the tree.
import type { Db } from "../platform/types.ts";
import type { Draft, Patch } from "./patch.ts";
import { type EditorNode, loadSite, type Site } from "./tree.ts";

type Read = { site: Site<EditorNode>; version: string; texts: Map<string, string> };
const known = new WeakMap<Site<EditorNode>, Promise<Read>>();

async function read(db: Db): Promise<Read> {
  const site = await loadSite(db, "drafts");
  const make = async () => {
    const texts = new Map([site.root, ...site.nodes].map((node) => [node.id, JSON.stringify(node)]));
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode([...texts.values()].join("\n")));
    return { site, texts, version: [...new Uint8Array(hash, 0, 12)].map((byte) => byte.toString(16).padStart(2, "0")).join("") };
  };
  const made = known.get(site) ?? make();
  known.set(site, made);
  return made;
}

export async function loadDraft(db: Db): Promise<Draft> {
  const { site, version } = await read(db);
  return { ...site, version, moves: [] };
}

/** Does something, and finds out what is different after it. Links reach further than one can tell from the change. */
export async function withPatch<T>(db: Db, work: () => Promise<T>): Promise<{ value: T; patch: Patch }> {
  const before = await read(db);
  const value = await work();
  const after = await read(db);
  const rows = after.site.nodes.map(({ id }) => id);
  const isSameOrder = rows.join() === before.site.nodes.map(({ id }) => id).join();
  return {
    value,
    patch: {
      from: before.version,
      to: after.version,
      changed: [after.site.root, ...after.site.nodes].filter(({ id }) => before.texts.get(id) !== after.texts.get(id)),
      removed: [...before.texts.keys()].filter((id) => !after.texts.has(id)),
      order: isSameOrder ? null : rows,
    },
  };
}
