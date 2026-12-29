import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FEATURE_NAMES } from "../content/features.ts";
import { canonical, isMedium } from "../content/paths.ts";
import type { SiteData } from "../server/api.ts";
import { useAction } from "./action.ts";
import { canFill, pathTo } from "./address.ts";
import { type Desk, useDesk } from "./desk.ts";
import { Full } from "./full.tsx";
import { isPlainClick, pointer } from "./input.ts";
import { Menu } from "./menu.tsx";
import { useMode } from "./mode.ts";
import { isMotionReduced, settle } from "./motion.ts";
import { NewRow } from "./new-row.tsx";
import { usePlace } from "./place.ts";
import { Problem } from "./problem.tsx";
import { loadWriter, Row, Text, View } from "./row.tsx";
import { useRest } from "./rest.ts";
import { useSearch } from "./search.ts";
import { useSite } from "./site.ts";
import { Status } from "./status.tsx";
import { NoThemeSwitch, ThemeSwitch } from "./theme.tsx";
import { Toolbar } from "./toolbar.tsx";

export function Tree({ loaded }: { loaded: SiteData }) {
  const { site, store } = useSite(loaded);
  const listing = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const clicked = useRef<string | null>(null);
  const place = usePlace(site, store);
  const { urls, open, go } = place;
  const { root, viewer, features } = site;
  // What is turned off also does nothing in an old address.
  const query = features.search ? place.query : "";
  const full = place.full && canFill(features, place.full) ? place.full : null;
  const { load: loadRest, failed, retry } = useRest(site, store, query.trim() !== "");
  const search = useSearch(site, query, place.result, listing);
  const children = useMemo(() => Map.groupBy(site.nodes, ({ parent }) => parent), [site]);

  /** What changes next happens at once, without motion. */
  const jump = () => {
    settle();
    clicked.current = null;
  };
  const showRow = (url: string) =>
    requestAnimationFrame(() =>
      listing.current?.querySelector(`li[data-url="${CSS.escape(url)}"] .row`)?.scrollIntoView({ block: "nearest" }),
    );
  const { desk, stop } = useDesk(site, store, place, jump, showRow);
  const mode = useMode(site.isEditing, store, listing, async () => {
    jump();
    return stop();
  });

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
    go({ open: isClosing ? [...open].filter((each) => each !== url) : [...open, url] });
  };

  const latest = useRef(toggle);
  latest.current = toggle;
  /** Does what needs the text of an entry. If that can't be loaded, the browser opens the page instead. */
  const withText = (url: string, next: () => void) => {
    if (!site.isPartial) return next();
    loadRest().then((isLoaded) => (isLoaded ? next() : window.location.assign(url)));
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
    const row = target.closest("summary");
    if (row) {
      event.preventDefault();
      if (target.closest("[data-tool]")) return;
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
    const { origin, pathname } = new URL(link?.href ?? picture?.src ?? "", window.location.href);
    if ((picture || isLive) && origin === window.location.origin && isMedium(pathname) && canFill(features, pathname)) {
      event.preventDefault();
      place.fill(canonical(pathname));
      return;
    }
    if (!link || link.origin !== window.location.origin || link.hash) return;
    const url = canonical(link.pathname);
    if (url !== "/" && !urls.includes(url)) return;
    event.preventDefault();
    if (url === "/") {
      jump();
      go({ open: [], full: null });
      window.scrollTo(0, 0);
    } else {
      withText(url, () => {
        jump();
        place.show(url);
        showRow(url);
      });
    }
  };

  useEffect(() => {
    if (!site.isEditing) return;
    loadWriter();
    // A file that misses the text would open in place of the page.
    const onDrag = (event: DragEvent) => event.dataTransfer?.types.includes("Files") && event.preventDefault();
    addEventListener("dragover", onDrag);
    addEventListener("drop", onDrag);
    return () => {
      removeEventListener("dragover", onDrag);
      removeEventListener("drop", onDrag);
    };
  }, [site.isEditing]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the page opens
  useEffect(() => {
    showRow(canonical(window.location.pathname));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the result changes
  useEffect(() => {
    if (search.current) showRow(search.current);
  }, [search.current, place.result]);

  // On every render, so that the keys always see what is on the page now.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewer && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === "e") {
        event.preventDefault();
        mode.toggle();
        return;
      }
      if (full || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement;
      if (target !== input.current) {
        if (event.key !== "/" || !input.current || target.isContentEditable || target.closest("input, textarea, select")) return;
        event.preventDefault();
        input.current.select();
      } else if (search.count > 1 && !event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        step(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const url = CSS.escape(search.current ?? "");
        const row = listing.current?.querySelector<HTMLElement>(`li[data-url="${url}"] .row`);
        (row?.querySelector("a") ?? row)?.click();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const view: View = {
    features,
    desk,
    children,
    open,
    revealed,
    result: { url: search.current, line: search.line },
    motion: { clicked: clicked.current, closing, finishClosing },
    fill: (url) => {
      for (const video of listing.current?.querySelectorAll("video") ?? []) video.pause();
      if (isMedium(url)) place.fill(url);
      else withText(url, () => place.fill(url));
    },
  };
  const status = !search.searching
    ? null
    : search.count
      ? `${search.index + 1}/${search.count}`
      : search.isComplete && !site.isPartial
        ? "no results"
        : failed ? "incomplete" : "searching";

  return (
    <>
      {/* The rows and links inside work with the keyboard by themselves. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
      <main data-features={FEATURE_NAMES.filter((name) => features[name]).join(" ")} onClick={onClick} onPointerDownCapture={(event) => void (pointer.type = event.pointerType)}>
        {features.theme ? <ThemeSwitch /> : <NoThemeSwitch />}
        {site.isEditing && site.outOfSync && (
          <p role="alert">Your change was saved. Other changes may be missing.{" "}
            <button type="button" onClick={() => store.reload().catch(() => {})}>[retry sync]</button>
          </p>
        )}
        <div className="root">
          {desk && root.state && <Status node={root} desk={desk} />}
          {desk && root.state && <Menu node={root} desk={desk} />}
          <Text node={root} desk={desk} isOpen className="prose intro" />
        </div>
        {features.search && (
          <search className="search">
            <label>
              <span aria-hidden="true">/</span>
              <input
                ref={input}
                type="text"
                value={query}
                onChange={(event) => type(event.target.value)}
                // Here, so that what is below hears of the key after it was used.
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  if (query) type("");
                  else event.currentTarget.blur();
                }}
                placeholder="search"
                aria-label="Search"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="go"
              />
            </label>
            {search.count > 1 && (
              <button type="button" aria-label="Previous result" onClick={() => step(-1)}>
                ↑
              </button>
            )}
            <output>
              {status}
              {search.count > 0 && <span>{search.count === 1 ? " result" : " results"}</span>}
            </output>
            {search.count > 1 && (
              <button type="button" aria-label="Next result" onClick={() => step(1)}>
                ↓
              </button>
            )}
            <button
              className="clear"
              type="button"
              aria-label="Clear search"
              onClick={() => {
                type("");
                input.current?.focus();
              }}
            >
              [x]
            </button>
          </search>
        )}
        {failed && search.searching && (
          <p role="alert">Some text couldn’t load. Results may be incomplete.{" "}
            <button type="button" onClick={retry}>[retry search]</button>
          </p>
        )}
        <View value={view}>
          <ul ref={listing} className="listing" aria-label="Contents of /" data-searching={search.searching || undefined}>
            {children.get("/")?.map((node) => (
              <Row key={node.id} node={node} />
            ))}
            {desk && <NewRow folder={root} desk={desk} />}
          </ul>
        </View>
        {full && (
          <Full key={full} url={full} node={site.nodes.find(({ url, raw }) => full === url || full === raw)} onClose={place.leaveFull} />
        )}
      </main>
      {desk?.panels.removed && <Undo key={desk.panels.removed.id} name={desk.panels.removed.name} desk={desk} />}
      {viewer && (
        <Toolbar
          viewer={viewer}
          isPreview={!site.isEditing}
          busy={mode.busy}
          problem={mode.problem}
          onSwitch={mode.toggle}
        />
      )}
    </>
  );
}

/** Says what was deleted, and takes it back. */
function Undo({ name, desk }: { name: string; desk: Desk }) {
  const { busy, problem, run } = useAction();
  const forget = useRef(() => desk.panels.setRemoved(null));
  useEffect(() => {
    if (busy || problem) return;
    const timer = setTimeout(forget.current, 10_000);
    return () => clearTimeout(timer);
  }, [busy, problem]);
  return (
    <div className="notice" role="status">
      {problem ? <Problem text={problem} /> : `${name} deleted `}
      {desk.canUndo && (
        <button type="button" disabled={busy} onClick={() => run(desk.commands.undo)}>
          [undo]
        </button>
      )}
    </div>
  );
}
