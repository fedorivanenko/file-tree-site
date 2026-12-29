// What a change did to the tree, so that the page can update that and nothing else.
// Browsers use this too; how a patch is made is in site-diff.ts.
import type { EditorNode, PublicNode, Site } from "./tree.ts";

type AnyNode = EditorNode | PublicNode;
export type Patch = {
  /** The versions of the tree before and after. A page that has another one has missed something. */
  from: string;
  to: string;
  changed: AnyNode[];
  removed: string[];
  /** The ids of all rows, if there are other ones now or in another order. */
  order: string[] | null;
};
/** The tree while someone edits it. */
export type Draft = Site<EditorNode> & {
  version: string;
  /** Only a full read can restore a missing change. */
  outOfSync?: true;
  /** Addresses that have changed since the page was opened, oldest first. */
  moves: { from: string; to: string }[];
};

/** The tree with a patch. Everything that is not in the patch stays the same object. */
export function applyPatch(site: Draft, { from, to, changed, removed, order }: Patch): Draft {
  const nodes = new Map(site.nodes.map((node) => [node.id, node]));
  const moves = [...site.moves];
  let { root } = site;
  for (const node of changed) {
    if (node.id === root.id) {
      if (node.state) root = node;
      continue;
    }
    const old = nodes.get(node.id);
    // Contents move with their folder, and one line for that is enough.
    if (
      old &&
      old.url !== node.url &&
      !moves.some(({ from, to }) => from.endsWith("/") && old.url.startsWith(from) && to + old.url.slice(from.length) === node.url)
    ) {
      moves.push({ from: old.url, to: node.url });
    }
    nodes.set(node.id, node);
  }
  for (const id of removed) nodes.delete(id);
  const rows = order ? order.flatMap((id) => nodes.get(id) ?? []) : [...nodes.values()];
  const next = { ...site, name: root.title, root, nodes: rows, moves };
  return site.outOfSync || site.version !== from ? { ...next, outOfSync: true } : { ...next, version: to };
}
