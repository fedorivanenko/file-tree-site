import { type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { canonical } from "../content/paths.ts";
import type { SiteData } from "../server/api.ts";
import { useAction } from "./action.ts";
import { pathTo } from "./address.ts";
import { type Desk, useDesk } from "./desk.ts";
import { isPlainClick, pointer, summonKeyboard } from "./input.ts";
import { Menu } from "./menu.tsx";
import { useMode } from "./mode.ts";
import { isMotionReduced, settle } from "./motion.ts";
import { NewRow } from "./new-row.tsx";
import { usePlace } from "./place.ts";
import { Problem } from "./problem.tsx";
import { loadWriter, Row, Text, View } from "./row.tsx";
import { useSearch } from "./search.ts";
import { useSite } from "./site.ts";
import { Status } from "./status.tsx";
import { Toolbar } from "./toolbar.tsx";

export function Tree({ loaded }: { loaded: SiteData }) {
  const { site, store } = useSite(loaded);
  const listing = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const clicked = useRef<string | null>(null);
  const place = usePlace(site, store);
  const { urls, query, open, go } = place;
  const { root, viewer } = site;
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
      toggle((row.closest("li") as HTMLElement).dataset.url as string);
      return;
    }
    const link = target.closest<HTMLAnchorElement>("a[href]");
    if (target.closest("[data-editable]")) {
      // With Cmd or Ctrl, links still open.
      if (link) event.preventDefault();
      if (isPlainClick(event)) startWriting(target, { x: event.clientX, y: event.clientY });
      return;
    }
    if (!link || link.origin !== window.location.origin || link.hash) return;
    const url = canonical(link.pathname);
    if (url !== "/" && !urls.includes(url)) return;
    event.preventDefault();
    jump();
    if (url === "/") {
      go({ open: [] });
      window.scrollTo(0, 0);
    } else {
      place.show(url);
      showRow(url);
    }
  };

  const startWriting = (target: Element, at: { x: number; y: number } | null) => {
    const text = target.closest(".content, .intro");
    const url = text?.closest<HTMLElement>("li[data-url]")?.dataset.url;
    const node = url ? site.nodes.find((each) => each.url === url) : root;
    if (!text || !node || !desk) return;
    const image = target.closest("img, video")?.getAttribute("src") ?? undefined;
    summonKeyboard();
    desk.write(node, at && { ...at, src: image && new URL(image, window.location.href).pathname });
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const target = event.target as Element;
    if (event.key !== "Enter" || !target.matches(".content[data-editable], .intro[data-editable]")) return;
    event.preventDefault();
    startWriting(target, null);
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
    if (search.current && place.result) showRow(search.current);
  }, [search.current, place.result]);

  // On every render, so that the keys always see what is on the page now.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewer && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === "e") {
        event.preventDefault();
        mode.toggle();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement;
      if (target !== input.current) {
        if (event.key !== "/" || desk?.text || target.isContentEditable || target.closest("input, textarea, select")) return;
        event.preventDefault();
        input.current?.select();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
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
    desk,
    children,
    open,
    revealed,
    result: { url: search.current, line: search.line },
    motion: { clicked: clicked.current, closing, finishClosing },
  };
  const status = !search.searching
    ? null
    : search.count
      ? `${search.index + 1}/${search.count}`
      : search.isComplete
        ? "no results"
        : "searching";

  return (
    <>
      {/* The rows and links inside work with the keyboard by themselves. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
      <main onClick={onClick} onKeyDown={onKeyDown} onPointerDownCapture={(event) => void (pointer.type = event.pointerType)}>
        <div className="root">
          {desk && root.state && <Status node={root} desk={desk} />}
          {desk && root.state && <Menu node={root} desk={desk} />}
          <Text node={root} desk={desk} className="prose intro" />
        </div>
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
              ‹
            </button>
          )}
          <output>
            {status}
            {search.count > 0 && <span>{search.count === 1 ? " result" : " results"}</span>}
          </output>
          {search.count > 1 && (
            <button type="button" aria-label="Next result" onClick={() => step(1)}>
              ›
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
        <View value={view}>
          <ul ref={listing} className="listing" aria-label="Contents of /" data-searching={search.searching || undefined}>
            {children.get("/")?.map((node) => (
              <Row key={node.id} node={node} />
            ))}
            {desk && <NewRow folder={root} desk={desk} />}
          </ul>
        </View>
      </main>
      {desk?.removed && <Undo key={desk.removed.id} name={desk.removed.name} desk={desk} />}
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
  const forget = useRef(desk.forgetRemoved);
  useEffect(() => {
    if (busy || problem) return;
    const timer = setTimeout(forget.current, 10_000);
    return () => clearTimeout(timer);
  }, [busy, problem]);
  return (
    <div className="notice" role="status">
      {problem ? <Problem text={problem} /> : `${name} deleted `}
      {desk.canUndo && (
        <button type="button" disabled={busy} onClick={() => run(desk.undo)}>
          [undo]
        </button>
      )}
    </div>
  );
}
