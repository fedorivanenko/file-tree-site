// Where someone is in the tree: what is open, and what they search for. All of it
// is in the address, also while an entry moves and its own address changes.
import { useLocation, useRouter } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import type { Node } from "../content/tree.ts";
import type { SiteData } from "../server/api.ts";
import { type Address, isWithin, pathTo, readAddress, writeAddress } from "./address.ts";

/** `folder` is where it is now. */
type Moved = { id: string; name: string; from: string; to: string; folder: Node };

/** The new address of what was moved or renamed, or of something in it. */
const follow = (url: string, from: string, to: string) => (isWithin(url, from) ? to + url.slice(from.length) : url);

/** The page after something was moved or renamed, until the server has sent it. */
function move(site: SiteData, { id, name, from, to, folder }: Moved): SiteData {
  const depth = folder.depth + 1;
  const deeper = depth - (site.nodes.find((node) => node.id === id)?.depth ?? depth);
  const change = <N extends Node>(node: N): N => {
    if (node.id === id) return { ...node, url: to, name, parent: folder.url, depth };
    if (!isWithin(node.url, from)) return node;
    return { ...node, url: follow(node.url, from, to), parent: follow(node.parent, from, to), depth: node.depth + deeper };
  };
  return site.isEditing ? { ...site, nodes: site.nodes.map(change) } : site;
}

export type Place = ReturnType<typeof usePlace>;

export function usePlace(own: SiteData) {
  const router = useRouter();
  const location = useLocation();
  const [moved, setMoved] = useState<Moved | null>(null);
  const isMoving = moved !== null && own.nodes.some(({ id, url }) => id === moved.id && url === moved.from);
  if (moved && !isMoving) setMoved(null);
  const site = useMemo(() => (isMoving ? move(own, moved) : own), [own, moved, isMoving]);
  /** Everything that can be open. */
  const urls = useMemo(() => site.nodes.filter(({ kind }) => kind !== "file").map(({ url }) => url), [site]);
  const address = useMemo(() => {
    const search = location.search as Record<string, string>;
    if (!isMoving) return readAddress(urls, location.pathname, search);
    // The address in the browser may still have the old name, or already the new one.
    const { from, to } = moved;
    const old = urls.map((url) => follow(url, to, from));
    const read = readAddress([...old, ...urls], location.pathname, search);
    return { ...read, open: [...new Set(read.open.map((url) => follow(url, from, to)))] };
  }, [urls, location.pathname, location.search, moved, isMoving]);

  // The field answers at once; the address follows a moment later.
  const [query, setQuery] = useState(address.query);
  const [seen, setSeen] = useState(address.query);
  if (seen !== address.query) {
    setSeen(address.query);
    if (query.trim() !== address.query) setQuery(address.query);
  }

  // What waits for the server still has to start from what is open by then.
  const latest = useRef({ urls, address, query });
  latest.current = { urls, address, query };

  /** It is still the same page, so it stays where it is. */
  const go = async (change: Partial<Address>, replace = false) => {
    const { urls, address, query } = latest.current;
    const next = writeAddress(urls, { ...address, query, ...change });
    if (next !== router.state.location.pathname + router.state.location.searchStr) await router.navigate({ href: next, replace, resetScroll: false });
  };

  return {
    site,
    urls,
    query,
    setQuery,
    result: address.result,
    open: useMemo(() => new Set(address.open), [address]),
    go,
    isOpen: (url: string) => latest.current.address.open.includes(url),
    /** Opens an entry with the folders around it, if it can be opened. */
    show: (url: string) => {
      const { urls, address } = latest.current;
      return go({ open: [...address.open, ...pathTo(urls, url)] });
    },
    /** Closes an entry and everything in it, before its address is gone. */
    leave: (url: string) => go({ open: latest.current.address.open.filter((each) => !isWithin(each, url)) }, true),
    /** An entry has a new address. */
    follow: async ({ id, url: from }: Node, { name, url: to }: { name: string; url: string }, folder: Node) => {
      if (to === from) return;
      setMoved({ id, name, from, to, folder });
      const { urls, address, query } = latest.current;
      const next = urls.map((url) => follow(url, from, to));
      const open = address.open.map((url) => follow(url, from, to));
      const around = pathTo(next, to).filter((url) => url !== to);
      await router.navigate({ href: writeAddress(next, { ...address, query, open: [...open, ...around] }), replace: true, resetScroll: false });
    },
  };
}
