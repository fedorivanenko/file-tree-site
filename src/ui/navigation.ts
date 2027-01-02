// Where someone is in the tree: what is open, and what they search for. All of it
// is in the address.
import { useLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SiteData } from "../server/api.ts";
import { type Address, pathTo, readAddress, writeAddress } from "./address.ts";
import type { Store } from "./site-store.ts";
import { isStatic } from "../content/paths.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** There is a dialog that was opened from the page before. */
    isFull?: boolean;
  }
}

/** Everything that can be open. */
const urlsOf = ({ nodes }: SiteData) => nodes.filter(({ kind }) => kind !== "file").map(({ url }) => url);

type Location = { pathname: string; search: object };
const read = (site: SiteData, urls: string[], { pathname, search }: Location) =>
  readAddress(urls, pathname, search as Record<string, string>, site.isEditing ? site.moves : []);

export type Place = ReturnType<typeof usePlace>;

export function usePlace(site: SiteData, store: Store) {
  const router = useRouter();
  const latest = useLocation();
  // A file can't know what comes after "?" in its address. React has to find the page as it was
  // written, and then the texts that should be open are still missing.
  const [isReady, setReady] = useState(!isStatic);
  const location = useMemo(() => (isReady ? latest : { pathname: latest.pathname, search: {} }), [isReady, latest]);
  const urls = useMemo(() => urlsOf(site), [site]);
  const address = useMemo(() => read(site, urls, location), [site, urls, location]);

  // The field answers at once; the address follows a moment later.
  const [query, setQuery] = useState(address.query);
  const [seen, setSeen] = useState(address.query);
  if (seen !== address.query) {
    setSeen(address.query);
    if (query.trim() !== address.query) setQuery(address.query);
  }
  const typed = useRef(query);
  typed.current = query;

  /** What waited for the server starts from how things are by then. */
  const now = () => {
    const urls = urlsOf(store.now());
    return { urls, address: read(store.now(), urls, router.latestLocation) };
  };
  /** It is still the same page, so it stays where it is. */
  const go = async (change: Partial<Address>, replace = false, state = {}) => {
    const { urls, address } = now();
    const next = writeAddress(urls, { ...address, query: typed.current, ...change });
    const { pathname, searchStr } = router.latestLocation;
    if (next !== pathname + searchStr) await router.navigate({ href: next, replace, state, resetScroll: false });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page opens
  useEffect(() => {
    if (isReady) return;
    const { open, full } = now().address;
    Promise.allSettled([...open, ...(full?.endsWith("/") ? [full] : [])].map(store.loadBranch)).then(() => setReady(true));
  }, []);

  return {
    urls,
    query,
    setQuery,
    result: address.result,
    open: useMemo(() => new Set(address.open), [address]),
    go,
    full: address.full,
    /** Opens a note or the file of a picture in a dialog. */
    fill: (url: string) => go({ full: url }, false, { isFull: true }),
    /** Back to where it was opened, so that the browser's own button doesn't show it again. */
    leaveFull: () => (router.latestLocation.state.isFull ? router.history.back() : void go({ full: null }, true)),
    isOpen: (url: string) => now().address.open.includes(url),
    /** Opens an entry with the folders around it, if it can be opened. */
    show: (url: string) => {
      const { urls, address } = now();
      return go({ open: [...address.open, ...pathTo(urls, url)], full: null });
    },
    /** Writes the address again after an entry has moved or is gone, with the folders around it open. */
    follow: (url: string) => {
      const { urls, address } = now();
      return go({ open: [...address.open, ...pathTo(urls, url).filter((each) => each !== url)] }, true);
    },
  };
}
