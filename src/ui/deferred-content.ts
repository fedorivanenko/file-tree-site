// The server only sends the texts that are open at an address, so that every page has
// its own content for search engines. The others follow as soon as someone does something.
import { useEffect, useRef, useState } from "react";
import type { SiteData } from "../server/api.ts";
import { parseSearch, readAddress } from "./address.ts";
import type { Store } from "./site-store.ts";

type Location = { pathname: string; searchStr: string };

/** Leaves out the texts that visitors don't see yet. People who are logged in get everything. */
export function withoutRest(site: SiteData, { pathname, searchStr }: Location): SiteData {
  if (site.isEditing || site.viewer) return site;
  const urls = site.nodes.filter(({ kind }) => kind !== "file").map(({ url }) => url);
  const address = readAddress(urls, pathname, parseSearch(searchStr));
  const open = new Set([...address.open, address.full]);
  return { ...site, isPartial: true, nodes: site.nodes.map((node) => (open.has(node.url) ? node : { ...node, html: "", metadata: [] })) };
}

/** Crawlers do none of these. Something like scrolling or a timer could load the rest for them too. */
const SIGNS = ["pointermove", "pointerdown", "keydown"];


/** `isNeeded` loads the rest right away. The function answers whether everything is there. */
export function useRest({ isPartial }: SiteData, store: Store, isNeeded: boolean) {
  const [failed, setFailed] = useState(false);
  const loading = useRef<Promise<boolean> | null>(null);
  const load = () =>
    (loading.current ??= store.reload().then(
      () => true,
      () => {
        setFailed(true);
        return false;
      },
    ));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `load` only uses what stays the same
  useEffect(() => {
    if (!isPartial) return;
    if (isNeeded) load();
    for (const sign of SIGNS) addEventListener(sign, load, { passive: true });
    return () => {
      for (const sign of SIGNS) removeEventListener(sign, load);
    };
  }, [isPartial, isNeeded]);
  const retry = () => {
    setFailed(false);
    loading.current = null;
    return load();
  };
  return { load, failed: isPartial && failed, retry };
}
