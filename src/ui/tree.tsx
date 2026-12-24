import { useLocation, useRouter } from "@tanstack/react-router";
import { createContext, lazy, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getSite, moveEntry, removeEntry, restoreEntry, setAttribute, type SiteData } from "../server/api.ts";
import { canonical, encodePath, isPlain, nameOf, parentOf } from "../content/paths.ts";
import { flushSync } from "react-dom";
import { canPublish } from "../auth/roles.ts";
import { toBlock } from "../content/document.ts";
import type { Node } from "../content/tree.ts";
import { useAction } from "./action.ts";
import { type Address, pathTo, readAddress, writeAddress } from "./address.ts";
import { type Desk, finishLine, isPlainClick, mayEdit, mayMove, pointer, summonKeyboard } from "./desk.ts";
import { Field, NewAttribute, Value } from "./field.tsx";
import { History } from "./history.tsx";
import { icons } from "./icons.ts";
import { Menu } from "./menu.tsx";
import { isMotionReduced, play, settle } from "./motion.ts";
import { NewRow } from "./new-row.tsx";
import { Problem } from "./problem.tsx";
import { useSearch } from "./search.ts";
import { Status } from "./status.tsx";
import { Toolbar } from "./toolbar.tsx";
import type { Start } from "./writer.tsx";

/** Large, and only for people who write. */
const loadWriter = () => import("./writer.tsx");
const Writer = lazy(loadWriter);

type View = {
  /** Only while editing. */
  desk: Desk | null;
  /** The entry whose text is being written. */
  editing: string | null;
  /** The entry whose name is being written because someone chose that in its menu. */
  naming: string | null;
  stopNaming: () => void;
  /** The rendered text of an entry, which is also where it is written. */
  text: (node: Node, className: string, title?: string) => React.ReactNode;
  /** The mark on what visitors don't see like this. */
  status: (node: Node) => React.ReactNode;
  children: Map<string, Node[]>;
  open: Set<string>;
  /** Folders that are only open because the current result is inside. */
  revealed: Set<string>;
  current?: string;
  line: string | null;
  /** The entry that was just clicked. Only that one moves; others jump. */
  clicked: { url: string | null };
  closing: string | null;
  finishClosing: () => void;
};
const View = createContext<View | null>(null);

const openable = (nodes: Node[]) => nodes.filter(({ kind }) => kind !== "file").map(({ url }) => url);

/**
 * The rows and where they are. First the one whose text is being read, which is
 * the last one above the middle, then those around it.
 */
function placesOf(listing: Element | null) {
  const middle = innerHeight / 2;
  const distance = (top: number) => (top <= middle ? middle - top : top * 1000);
  return [...(listing?.querySelectorAll(".row") ?? [])]
    .filter((row) => row.getClientRects().length > 0)
    .map((row) => ({ row, top: row.getBoundingClientRect().top }))
    .sort((a, b) => distance(a.top) - distance(b.top));
}

/** Remembered by the browser, and read by the server; see server/api.ts. */
function rememberMode(isEditing: boolean) {
  // biome-ignore lint/suspicious/noDocumentCookie: Safari has no other way for sites without HTTPS
  document.cookie = `mode=${isEditing ? "edit" : "preview"}; path=/; max-age=31536000; samesite=lax`;
}

type Moved = { id: string; path: string; from: string; to: string };

/** Whether an address is that of an entry or of something in it. */
const isWithin = (url: string, entry: string) => url === entry || (entry.endsWith("/") && url.startsWith(entry));

/** The new address of what was moved or renamed, or of something in it. */
const follow = (url: string, from: string, to: string) => (isWithin(url, from) ? to + url.slice(from.length) : url);

/** The page after something was moved or renamed, until the server has sent it. */
function move(site: SiteData, { id, path, from, to }: Moved): SiteData {
  const depth = parentOf(path).split("/").length - 1;
  const deeper = depth - (site.nodes.find((node) => node.id === id)?.depth ?? depth);
  const nodes = site.nodes.map((node) => {
    if (node.id === id) return { ...node, url: to, name: nameOf(path), parent: `/${encodePath(parentOf(path))}`, depth };
    if (!isWithin(node.url, from)) return node;
    return { ...node, url: follow(node.url, from, to), parent: follow(node.parent, from, to), depth: node.depth + deeper };
  });
  return { ...site, nodes };
}

export function Tree({ site: own }: { site: SiteData }) {
  const { viewer } = own;
  const isPreview = viewer !== null && !own.isEditing;
  const [moved, setMoved] = useState<Moved | null>(null);
  const isMoving = moved !== null && own.nodes.some(({ id, url }) => id === moved.id && url === moved.from);
  if (moved && !isMoving) setMoved(null);
  const site = useMemo(() => (isMoving ? move(own, moved) : own), [own, moved, isMoving]);
  const [editing, setEditing] = useState<{ id: string; start: Start } | null>(null);
  /** The entry whose history is open. */
  const [past, setPast] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  /** What was just deleted, as long as that can be undone here. */
  const [removed, setRemoved] = useState<{ id: string; name: string; url: string; wasOpen: boolean } | null>(null);
  const undoing = useAction();
  /** Saves what is in the editor. False if that failed, and then it has to stay. */
  const finishEditing = useRef<(() => boolean | Promise<boolean>) | null>(null);
  const switching = useAction();
  const router = useRouter();
  const location = useLocation();
  const listing = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const clicked = useRef<string | null>(null);

  const urls = useMemo(() => openable(site.nodes), [site]);
  const address = useMemo(() => {
    const search = location.search as Record<string, string>;
    if (!isMoving) return readAddress(urls, location.pathname, search);
    // The address in the browser may still have the old name, or already the new one.
    const { from, to } = moved;
    const old = urls.map((url) => follow(url, to, from));
    const read = readAddress([...old, ...urls], location.pathname, search);
    return { ...read, open: [...new Set(read.open.map((url) => follow(url, from, to)))] };
  }, [urls, location.pathname, location.search, moved, isMoving]);
  const children = useMemo(() => Map.groupBy(site.nodes, ({ parent }) => parent), [site]);

  // The field answers at once; the address follows a moment later.
  const [query, setQuery] = useState(address.query);
  const [seen, setSeen] = useState(address.query);
  if (seen !== address.query) {
    setSeen(address.query);
    if (query.trim() !== address.query) setQuery(address.query);
  }
  const search = useSearch(site, query, address.result, listing);

  const open = useMemo(() => new Set(address.open), [address]);
  /** Folders around a result that someone has closed again. */
  const [folded, setFolded] = useState<{ result?: string; urls: string[] }>({ urls: [] });
  const revealed = useMemo(() => {
    const around = search.current ? pathTo(urls, search.current).filter((url) => url !== search.current) : [];
    const closed = folded.result === search.current ? folded.urls : [];
    return new Set(around.filter((url) => !open.has(url) && !closed.includes(url)));
  }, [urls, search.current, open, folded]);

  const go = (change: Partial<Address>, replace = false) => {
    const next = writeAddress(urls, { ...address, query, result: search.index, ...change });
    if (next === location.pathname + location.searchStr) return;
    // It is still the same page, so it stays where it is.
    router.navigate({ href: next, replace, resetScroll: false });
  };

  // Tools come and go above what is being read, which should not move.
  const places = useRef<ReturnType<typeof placesOf>>([]);
  const scrolled = useRef({ now: 0, before: 0, after: -1 });
  const switchMode = async () => {
    if (!viewer || switching.busy) return;
    if (!(await finishLine()) || !(await finishWriting())) return;
    setEditing(null);
    setPast(null);
    setNaming(null);
    setRemoved(null);
    rememberMode(isPreview);
    const next = await switching.run(async () => {
      const site = await getSite().catch(() => null);
      return site ? { ok: true, value: site } : { ok: false, problem: "The site can't be reached. Check your connection and try again." };
    }, false);
    if (!next) return rememberMode(!isPreview);
    jump();
    places.current = placesOf(listing.current);
    scrolled.current.now = scrollY;
    await router.invalidate();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the mode changes
  useLayoutEffect(() => {
    if (!places.current.length) return;
    const { now, before, after } = scrolled.current;
    // Drafts are gone in the preview, so the first row that is still there counts.
    const place = places.current.find(({ row }) => row.isConnected && row.getClientRects().length > 0);
    places.current = [];
    // Back without having scrolled means back to the same place.
    if (now === after) scrollTo({ top: before });
    // At the very top, the introduction is what is being read.
    else if (place && now > 0) scrollBy(0, place.row.getBoundingClientRect().top - place.top);
    scrolled.current = { now, before: now, after: scrollY };
  }, [isPreview]);

  const [closing, setClosing] = useState<string | null>(null);
  // At once, or the rows would show again for a moment after they have faded.
  const stopNaming = useCallback(() => setNaming(null), []);
  const finishClosing = useCallback(() => flushSync(() => setClosing(null)), []);

  /** What changes next happens at once, without motion. */
  const jump = () => {
    settle();
    clicked.current = null;
  };

  const type = (text: string) => {
    jump();
    setQuery(text);
    // An opened result keeps the folders around it open when the search ends.
    const kept = text.trim() ? address.open : address.open.flatMap((url) => pathTo(urls, url));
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
    go({ open: isClosing ? address.open.filter((each) => each !== url) : [...address.open, url] });
  };

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element;
    if (target.closest("[data-writing], [data-field]")) return;
    const row = target.closest("summary");
    if (row) {
      event.preventDefault();
      if (target.closest(".status, .actions")) return;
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
    go({ open: url === "/" ? [] : [...address.open, ...pathTo(urls, url)] });
    if (url === "/") window.scrollTo(0, 0);
    else showRow(url);
  };

  /** Saves whatever is being written. False if that failed. */
  const finishWriting = async () => (await finishEditing.current?.()) ?? true;

  const startWriting = async (target: Element, at: { x: number; y: number } | null) => {
    const text = target.closest(".content, .intro");
    const url = text?.closest<HTMLElement>("li[data-url]")?.dataset.url;
    const node = url ? site.nodes.find((each) => each.url === url) : site.root;
    if (!text || !node || !desk || !mayEdit(node, desk)) return;
    const image = target.closest("img, video")?.getAttribute("src") ?? undefined;
    summonKeyboard();
    const start = at && { ...at, src: image && new URL(image, window.location.href).pathname };
    if (!(await finishWriting()) || !(await finishLine())) return;
    setEditing({ id: node.id, start });
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const target = event.target as Element;
    if (event.key !== "Enter" || !target.matches(".content[data-editable], .intro[data-editable]")) return;
    event.preventDefault();
    startWriting(target, null);
  };

  useEffect(() => {
    if (!own.isEditing) return;
    loadWriter();
    // A file that misses the text would open in place of the page.
    const onDrag = (event: DragEvent) => event.dataTransfer?.types.includes("Files") && event.preventDefault();
    addEventListener("dragover", onDrag);
    addEventListener("drop", onDrag);
    return () => {
      removeEventListener("dragover", onDrag);
      removeEventListener("drop", onDrag);
    };
  }, [own.isEditing]);

  // Closing the entry closes its editor.
  const edited = editing && site.nodes.find(({ id }) => id === editing.id);
  const isEditedOpen = !!edited && open.has(edited.url);
  const wasEditedOpen = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the entry closes
  useEffect(() => {
    const isClosed = wasEditedOpen.current && !isEditedOpen;
    wasEditedOpen.current = isEditedOpen;
    if (!isClosed || !edited) return;
    const { id } = edited;
    finishWriting().then((isDone) => {
      if (isDone) setEditing((now) => (now?.id === id ? null : now));
    });
  }, [isEditedOpen]);

  const created = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the tree has changed
  useEffect(() => {
    const url = created.current;
    if (!url || !urls.includes(url)) return;
    created.current = null;
    jump();
    go({ open: [...address.open, url] });
  }, [urls]);

  const showRow = (url: string) =>
    requestAnimationFrame(() =>
      listing.current?.querySelector(`li[data-url="${CSS.escape(url)}"] .row`)?.scrollIntoView({ block: "nearest" }),
    );

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the page opens
  useEffect(() => {
    showRow(canonical(location.pathname));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the result changes
  useEffect(() => {
    if (search.current && address.result) showRow(search.current);
  }, [search.current, address.result]);

  // On every render, so that the keys always see what is on the page now.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewer && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === "e") {
        event.preventDefault();
        switchMode();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement;
      if (target !== input.current) {
        if (event.key !== "/" || editing || target.isContentEditable || target.closest("input, textarea, select")) return;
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

  const { root } = site;
  /** Moves or renames an entry on the server, and at once on the page and in the address. */
  const place = async ({ id, url: from }: Node, path: string, reveal: boolean) => {
    const result = await moveEntry({ data: { id, path } });
    if (!result.ok || result.value === from) return result;
    const to = result.value;
    jump();
    setMoved({ id, path, from, to });
    const next = urls.map((url) => follow(url, from, to));
    const around = reveal ? pathTo(next, to).filter((url) => url !== to) : [];
    const href = writeAddress(next, { ...address, query, result: search.index, open: [...address.open.map((url) => follow(url, from, to)), ...around] });
    await router.navigate({ href, replace: true, resetScroll: false });
    if (reveal) showRow(to);
    return result;
  };
  /** Opens an entry without motion, if it can be opened. */
  const reveal = ({ path, url }: Node) => {
    if (!path || open.has(url) || !urls.includes(url)) return;
    jump();
    go({ open: [...address.open, url] });
  };
  const desk: Desk | null = viewer && !isPreview ? {
    viewer,
    folders: site.nodes.filter(({ kind }) => kind === "folder"),
    onCreated: ({ id, url, isFolder }) => {
      created.current = url;
      if (!isFolder) setEditing({ id, start: null });
    },
    finish: async () => {
      if (!(await finishLine()) || !(await finishWriting())) return false;
      setEditing(null);
      return true;
    },
    rename: async (node, name) => {
      if (!name) return { ok: false, problem: "Write a name, or press Esc to keep the old one." };
      if (name.includes("/")) return { ok: false, problem: "A name can't have a / in it." };
      const { kind, path } = node;
      // The extension of a file can be left out.
      const extension = kind === "folder" || kind === "note" || name.includes(".") ? "" : /\.[^.]*$/.exec(path)?.[0];
      return place(node, parentOf(path) + name + (kind === "folder" ? "/" : extension), false);
    },
    startNaming: async (node) => {
      if (!(await desk?.finish())) return;
      reveal(node);
      setNaming(node.id);
    },
    move: async (node, folder) => {
      const result = await place(node, folder + nameOf(node.path), true);
      if (result.ok) await router.invalidate();
      return result;
    },
    openHistory: async (node) => {
      if (!(await desk?.finish())) return;
      setPast(node.id);
      reveal(node);
    },
    remove: async (node) => {
      const result = await removeEntry({ data: { id: node.id } });
      if (!result.ok) return result;
      const { id, name, url } = node;
      undoing.setProblem(null);
      setRemoved({ id, name, url, wasOpen: open.has(url) });
      jump();
      // First, because its address is gone.
      const href = writeAddress(urls, { ...address, query, result: search.index, open: address.open.filter((each) => !isWithin(each, url)) });
      await router.navigate({ href, replace: true, resetScroll: false });
      await router.invalidate();
      return result;
    },
  } : null;
  const undo = async () => {
    if (!removed) return;
    if (removed.wasOpen) created.current = removed.url;
    if (!(await undoing.run(() => restoreEntry({ data: { id: removed.id } })))) return;
    setRemoved(null);
    showRow(removed.url);
  };
  useEffect(() => {
    if (!removed || undoing.problem) return;
    const timer = setTimeout(() => setRemoved(null), 10_000);
    return () => clearTimeout(timer);
  }, [removed, undoing.problem]);
  const text = (node: Node, className: string, title = "") => {
    const isWritable = desk !== null && mayEdit(node, desk);
    const html = title + node.html;
    if (desk && past === node.id) return <History node={node} viewer={desk.viewer} onClose={() => setPast(null)} />;
    if (!html && !isWritable) return null;
    const rendered = <div className={className} {...(isWritable && { "data-editable": "", tabIndex: 0 })} data-placeholder={html ? undefined : "text"} dangerouslySetInnerHTML={{ __html: html }} />;
    if (!desk || editing?.id !== node.id) return rendered;
    return (
      <Suspense fallback={rendered}>
        <Writer
          key={node.id}
          node={node}
          viewer={desk.viewer}
          start={editing.start}
          className={className}
          finish={finishEditing}
          onClose={() => setEditing((now) => (now?.id === node.id ? null : now))}
        >
          {rendered}
        </Writer>
      </Suspense>
    );
  };
  const statusOf = (node: Node) =>
    desk && (
      <Status
        node={node}
        viewer={desk.viewer}
        onBefore={async () => {
          if (editing?.id !== node.id) return true;
          if (!(await finishWriting())) return false;
          setEditing(null);
          return true;
        }}
      />
    );
  const view: View = {
    desk,
    editing: desk && (editing?.id ?? null),
    naming,
    stopNaming,
    text,
    status: statusOf,
    children,
    open,
    revealed,
    current: search.current,
    line: search.line,
    clicked: { url: clicked.current },
    closing,
    finishClosing,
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
          {statusOf(root)}
          {desk && <Menu node={root} desk={desk} />}
          {text(root, "prose intro", `<h1>${escapeText(root.title)}</h1>`)}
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
            {desk && <NewRow folder="" depth={0} desk={desk} />}
          </ul>
        </View>
      </main>
      {removed && (
        <div className="notice" role="status">
          {undoing.problem ? <Problem text={undoing.problem} /> : `${removed.name} deleted `}
          {viewer && canPublish(viewer.role) && (
            <button type="button" disabled={undoing.busy} onClick={undo}>
              [undo]
            </button>
          )}
        </div>
      )}
      {viewer && (
        <Toolbar
          viewer={viewer}
          isPreview={isPreview}
          busy={switching.busy}
          problem={switching.problem}
          onSwitch={switchMode}
        />
      )}
    </>
  );
}

const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

const Icon = ({ name }: { name: keyof typeof icons }) => (
  <svg className="icon" width="20" height="20" viewBox="0 -960 960 960" aria-hidden="true">
    <path d={icons[name]} />
  </svg>
);

function iconOf({ kind, name }: Node): keyof typeof icons {
  if (kind === "image") return "image";
  if (kind === "note") return "document";
  if (kind === "video") return "movie";
  return /\.(json|csv|xml|ya?ml)$/i.test(name) ? "data" : "code";
}

function Row({ node }: { node: Node }) {
  const view = useContext(View) as View;
  const isCurrent = view.current === node.url;
  const cells = (
    <>
      <span className="summary">{node.summary}</span>
      <span className="detail">{!view.desk || (node.published && !node.edited) ? node.detail : view.status(node)}</span>
      {view.desk && <Menu node={node} desk={view.desk} />}
      {isCurrent && view.line !== null && <span className="match">{view.line}</span>}
    </>
  );
  const name = <span className="name">{node.name}</span>;
  return (
    <li data-url={node.url} data-current={isCurrent || undefined} data-editing={view.editing === node.id || undefined} style={{ "--depth": node.depth } as React.CSSProperties}>
      {node.kind === "file" ? (
        <div className="row">
          {view.desk && view.naming === node.id ? (
            <span className="entry">
              <Icon name={iconOf(node)} />
              <NameField node={node} desk={view.desk} view={view} isStarted />
            </span>
          ) : (
            <a className="entry" href={node.url}>
              <Icon name={iconOf(node)} />
              {name}
            </a>
          )}
          {cells}
        </div>
      ) : (
        <Details node={node} view={view}>
          <summary className="row">
            <span className="entry">
              {node.kind === "folder" ? (
                <>
                  <span className="closed">
                    <Icon name="folder" />
                  </span>
                  <span className="opened">
                    <Icon name="folderOpen" />
                  </span>
                </>
              ) : (
                <Icon name={iconOf(node)} />
              )}
              {name}
            </span>
            {cells}
          </summary>
        </Details>
      )}
    </li>
  );
}

const NameField = ({ node, desk, view, isStarted }: { node: Node; desk: Desk; view: View; isStarted: boolean }) => (
  <Field name="name" value={node.name.replace(/\/$/, "")} onSave={(name) => desk.rename(node, name)} isStarted={isStarted} onClose={view.stopNaming} />
);

function Details({ node, view, children: summary }: { node: Node; view: View; children: React.ReactNode }) {
  const { open, revealed, clicked, finishClosing } = view;
  const details = useRef<HTMLDetailsElement>(null);
  const isRevealed = revealed.has(node.url);
  const isOpen = open.has(node.url) || isRevealed;
  // An entry that is closing stays open in the page until its rows are gone.
  const isClosing = view.closing === node.url && !isOpen;

  const before = useRef(isOpen);
  useLayoutEffect(() => {
    if (before.current === isOpen) return;
    before.current = isOpen;
    if (!details.current || clicked.url !== node.url || isMotionReduced()) return;
    play(details.current, isOpen, finishClosing);
  }, [isOpen, clicked, node.url, finishClosing]);

  // Videos load when their entry opens, and stop when it closes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: an edit can add a video
  useEffect(() => {
    for (const video of details.current?.querySelectorAll<HTMLVideoElement>(":scope > div > .content video") ?? []) {
      if (isOpen && !isRevealed) video.preload = "metadata";
      else video.pause();
    }
  }, [isOpen, isRevealed, node.html]);

  const inside = view.children.get(node.url);
  const isFolder = node.kind === "folder";
  const canAdd = isFolder && view.desk;
  const desk = view.desk && mayMove(node, view.desk) ? view.desk : null;
  const isWritable = desk !== null && mayEdit(node, desk) && !isPlain(node.path);
  const written = node.attributes.filter(([key]) => key && key !== "summary");
  const content = view.text(node, `content prose${isFolder ? " description" : ""}`);
  const metadata = (node.metadata.length > 0 || desk) && (
    <dl className="metadata">
      {desk && (
        <div className="own">
          <dt>Name</dt>
          <dd>
            <NameField node={node} desk={desk} view={view} isStarted={isOpen && view.naming === node.id} />
          </dd>
        </div>
      )}
      {isWritable && (
        <div className="own">
          <dt>Summary</dt>
          <dd>
            <Field name="summary" value={node.summary} onSave={(value) => setAttribute({ data: { id: node.id, name: "summary", value: toBlock(value) } })} />
          </dd>
        </div>
      )}
      {node.metadata.map(([label, value], at) => (
        <div key={label}>
          <dt>{label}</dt>
          {isWritable ? (
            <dd>
              <Value id={node.id} name={written[at][0]} value={written[at][1]}>
                <span dangerouslySetInnerHTML={{ __html: value }} />
              </Value>
            </dd>
          ) : (
            <dd dangerouslySetInnerHTML={{ __html: value }} />
          )}
        </div>
      ))}
      {isWritable && (
        <div className="own">
          <dt>
            <NewAttribute id={node.id} />
          </dt>
        </div>
      )}
    </dl>
  );
  const body = isFolder ? (
    <>
      {content}
      {metadata}
    </>
  ) : (
    <>
      {metadata}
      {content}
      {node.raw && (
        <p className="original">
          <a href={node.raw}>Original</a>
        </p>
      )}
    </>
  );
  return (
    <details
      ref={details}
      open={isOpen || isClosing}
      data-closing={isClosing || undefined}
      data-revealed={isRevealed || undefined}
    >
      {summary}
      <div style={{ "--depth": node.depth + 1 } as React.CSSProperties}>
        {body}
        {(inside || canAdd) && (
          <ul aria-label={`Contents of ${node.url}`}>
            {inside?.map((child) => (
              <Row key={child.id} node={child} />
            ))}
            {canAdd && <NewRow folder={node.path} depth={node.depth + 1} desk={view.desk as Desk} />}
          </ul>
        )}
      </div>
    </details>
  );
}
