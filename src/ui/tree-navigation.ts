import { type MouseEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { based, canonical, isMedium, unbased } from "../content/paths.ts";
import type { SiteData } from "../server/api.ts";
import { canFill, pathTo } from "./address.ts";
import { isPlainClick } from "./input.ts";
import { isMotionReduced, settle } from "./motion.ts";
import type { Place } from "./navigation.ts";
import type { useSearch } from "./search.ts";

export function useTreeNavigation(
  site: SiteData,
  place: Place,
  search: ReturnType<typeof useSearch>,
  listing: RefObject<HTMLUListElement | null>,
  loadBranch: (url: string) => Promise<boolean>,
) {
  const { features } = site;
  const { urls, open, go } = place;
  const [pending, setPending] = useState<string[]>([]);
  const clicked = useRef<string | null>(null);
  /** What changes next happens at once, without motion. */
  const jump = () => {
    settle();
    clicked.current = null;
  };
  const showRow = (url: string) =>
    requestAnimationFrame(() => listing.current?.querySelector(`li[data-url="${CSS.escape(url)}"] .row`)?.scrollIntoView({ block: "nearest" }));
  /** Folders around a result that someone has closed again. */
  const [folded, setFolded] = useState<{ result?: string; urls: string[] }>({ urls: [] });
  const revealed = useMemo(() => {
    const around = search.current ? pathTo(urls, search.current).filter((url) => url !== search.current) : [];
    const closed = folded.result === search.current ? folded.urls : [];
    return new Set(around.filter((url) => !open.has(url) && !closed.includes(url)));
  }, [urls, search.current, open, folded]);

  const [closing, setClosing] = useState<string | null>(null);
  // At once, or the rows would show again for a moment after they have faded.
  const finishClosing = useCallback(() => flushSync(() => setClosing(null)), []);

  const type = (text: string) => {
    jump();
    place.setQuery(text);
    // An opened result keeps the folders around it open when the search ends.
    const kept = text.trim() ? [...open] : [...open].flatMap((url) => pathTo(urls, url));
    go({ query: text, result: 0, open: kept }, true);
  };

  const step = (direction: number) => {
    if (!search.count) return;
    jump();
    go({ result: (search.index + direction + search.count) % search.count }, true);
  };

  const toggle = (url: string) => {
    settle();
    clicked.current = url;
    const isClosing = open.has(url) || revealed.has(url);
    setClosing(isClosing && !isMotionReduced() ? url : null);
    // The search would open it again.
    if (isClosing && search.current) {
      setFolded({ result: search.current, urls: [...(folded.result === search.current ? folded.urls : []), url] });
    }
    return go({ open: isClosing ? [...open].filter((each) => each !== url) : [...open, url] });
  };

  const latest = useRef(toggle);
  latest.current = toggle;
  /** Does what needs the text of an entry. If that can't be loaded, the browser opens the page instead. */
  const withText = (url: string, next: () => unknown) => {
    if (!site.isPartial || site.loadedUrls?.includes(url)) return next();
    if (pending.includes(url)) return;
    // Until the entry is open, or its loading dots would leave a gap for a moment.
    setPending((urls) => [...urls, url]);
    loadBranch(url)
      .catch(() => false)
      .then((isLoaded) => (isLoaded ? next() : window.location.assign(based(url))))
      .finally(() => setPending((urls) => urls.filter((entry) => entry !== url)));
  };

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element;
    if (target.closest("[data-writing], [data-field]")) {
      // Until the editor is ready, the text in its place still has real links.
      if (target.closest("a")) event.preventDefault();
      return;
    }
    const row = target.closest("[data-toggle]");
    if (row) {
      if (target.closest("[data-tool]")) return;
      event.preventDefault();
      // Keys have no clicks to count. Selecting something in a row doesn't open it.
      if (event.detail > 0 && !isPlainClick(event)) return;
      const url = (row.closest("li") as HTMLElement).dataset.url as string;
      if (open.has(url)) toggle(url);
      else withText(url, () => latest.current(url));
      return;
    }
    const link = target.closest<HTMLAnchorElement>("a[href]");
    const picture = target.closest<HTMLImageElement>(".content img");
    const isLive = link?.matches(".live");
    const { origin, pathname: full } = new URL(link?.href ?? picture?.src ?? "", window.location.href);
    const pathname = unbased(full);
    if ((picture || isLive) && origin === window.location.origin && isMedium(pathname) && canFill(features, pathname)) {
      event.preventDefault();
      place.fill(canonical(pathname));
      return;
    }
    if (!link || link.origin !== window.location.origin || link.hash) return;
    const url = canonical(pathname);
    if (url !== "/" && !urls.includes(url)) return;
    event.preventDefault();
    if (url === "/") {
      jump();
      go({ open: [], full: null });
      window.scrollTo(0, 0);
    } else {
      withText(url, () => {
        jump();
        const shown = place.show(url);
        showRow(url);
        return shown;
      });
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the page opens
  useEffect(() => {
    showRow(canonical(unbased(window.location.pathname)));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the result changes
  useEffect(() => {
    if (search.current) showRow(search.current);
  }, [search.current, place.result]);

  return {
    pending,
    type,
    step,
    jump,
    showRow,
    onClick,
    revealed,
    motion: { clicked: clicked.current, closing, finishClosing },
    fill: (url: string) => {
      for (const media of listing.current?.querySelectorAll<HTMLMediaElement>("video, audio") ?? []) media.pause();
      if (isMedium(url)) place.fill(url);
      else withText(url, () => place.fill(url));
    },
  };
}
