import { useLocation, useRouter } from "@tanstack/react-router";
import { createContext, type MouseEvent, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getPreview, type SiteData } from "../server/api.ts";
import { canonical } from "../content/paths.ts";
import type { Node, Site } from "../content/tree.ts";
import { useAction } from "./action.ts";
import { type Address, pathTo, readAddress, writeAddress } from "./address.ts";
import { Editable, type Mode } from "./editor.tsx";
import { icons } from "./icons.ts";
import { isMotionReduced, play, settle } from "./motion.ts";
import { useSearch } from "./search.ts";
import { Toolbar } from "./toolbar.tsx";

type View = {
  viewer: SiteData["viewer"];
  mode: Mode;
  children: Map<string, Node[]>;
  open: Set<string>;
  /** Folders that are only open because the current result is inside. */
  revealed: Set<string>;
  current?: string;
  line: string | null;
  /** The entry that was just clicked. Only that one moves; others jump. */
  clicked: { url: string | null };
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

export function Tree({ site: own }: { site: SiteData }) {
  const { viewer } = own;
  const [preview, setPreview] = useState<Site | null>(null);
  const [texts] = useState(() => new Map<string, string>());
  const site = preview ?? own;
  const isPreview = preview !== null;
  const mode = useMemo(() => ({ isPreview, texts }), [isPreview, texts]);
  const switching = useAction();
  const router = useRouter();
  const location = useLocation();
  const listing = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const clicked = useRef<string | null>(null);

  const urls = useMemo(() => openable(site.nodes), [site]);
  const address = useMemo(
    () => readAddress(urls, location.pathname, location.search as Record<string, string>),
    [urls, location.pathname, location.search],
  );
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
  const revealed = useMemo(() => {
    const around = search.current ? pathTo(urls, search.current).filter((url) => url !== search.current) : [];
    return new Set(around.filter((url) => !open.has(url)));
  }, [urls, search.current, open]);

  const go = (change: Partial<Address>, replace = false) => {
    const next = writeAddress(urls, { ...address, query, result: search.index, ...change });
    if (next === location.pathname + location.searchStr) return;
    if (replace) router.history.replace(next);
    else router.history.push(next);
  };

  // Tools come and go above what is being read, which should not move.
  const places = useRef<ReturnType<typeof placesOf>>([]);
  const scrolled = useRef({ now: 0, before: 0, after: -1 });
  const switchMode = async () => {
    if (!viewer || switching.busy) return;
    const next = isPreview ? null : await switching.run(() => getPreview({ data: { texts: [...texts] } }), false);
    if (!isPreview && !next) return;
    jump();
    places.current = placesOf(listing.current);
    scrolled.current.now = scrollY;
    setPreview(next ? next.value : null);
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
    go({ open: open.has(url) ? address.open.filter((each) => each !== url) : [...address.open, url] });
  };

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as Element;
    const row = target.closest("summary");
    if (row) {
      event.preventDefault();
      toggle((row.closest("li") as HTMLElement).dataset.url as string);
      return;
    }
    const link = target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.origin !== window.location.origin || link.hash) return;
    const url = canonical(link.pathname);
    if (url !== "/" && !urls.includes(url)) return;
    event.preventDefault();
    jump();
    go({ open: url === "/" ? [] : [...address.open, ...pathTo(urls, url)] });
    showRow(url);
  };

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
        if (event.key !== "/" || target.closest("input, textarea, select")) return;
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
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (query) type("");
        else input.current?.blur();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const { root } = site;
  const view: View = {
    viewer,
    mode,
    children,
    open,
    revealed,
    current: search.current,
    line: search.line,
    clicked: { url: clicked.current },
  };
  const intro = <div className="prose intro" dangerouslySetInnerHTML={{ __html: `<h1>${escapeText(root.title)}</h1>${root.html}` }} />;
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
      <main onClick={onClick}>
        {viewer ? (
          <Editable node={root} viewer={viewer} mode={mode}>
            {intro}
          </Editable>
        ) : (
          intro
        )}
        <search className="search">
          <label>
            <span aria-hidden="true">/</span>
            <input
              ref={input}
              type="text"
              value={query}
              onChange={(event) => type(event.target.value)}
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
          </ul>
        </View>
      </main>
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
      <span className="detail">{node.published ? node.detail : <span className="draft">draft</span>}</span>
      {isCurrent && view.line !== null && <span className="match">{view.line}</span>}
    </>
  );
  const name = <span className="name">{node.name}</span>;
  return (
    <li data-url={node.url} data-current={isCurrent || undefined} style={{ "--depth": node.depth } as React.CSSProperties}>
      {node.kind === "file" ? (
        <FileRow node={node}>
          <div className="row">
            <a className="entry" href={node.url}>
              <Icon name={iconOf(node)} />
              {name}
            </a>
            {cells}
          </div>
        </FileRow>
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

/** Other files open directly, so their tools are always below the row. */
function FileRow({ node, children }: { node: Node; children: React.ReactNode }) {
  const { viewer, mode } = useContext(View) as View;
  if (!viewer || node.id === "feed") return children;
  return (
    <>
      {children}
      <div style={{ "--depth": node.depth + 1 } as React.CSSProperties}>
        <Editable node={node} viewer={viewer} mode={mode} />
      </div>
    </>
  );
}

function Details({ node, view, children: summary }: { node: Node; view: View; children: React.ReactNode }) {
  const { viewer, mode, open, revealed, clicked } = view;
  const details = useRef<HTMLDetailsElement>(null);
  const isRevealed = revealed.has(node.url);
  const isOpen = open.has(node.url) || isRevealed;
  const [wasOpen, setWasOpen] = useState(isOpen);
  // An entry that is closing stays open in the page until its rows are gone.
  const [isClosing, setClosing] = useState(false);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    setClosing(!isOpen && clicked.url === node.url && !isMotionReduced());
  }

  const before = useRef(isOpen);
  useLayoutEffect(() => {
    if (before.current === isOpen) return;
    before.current = isOpen;
    if (!details.current || clicked.url !== node.url || isMotionReduced()) return;
    play(details.current, isOpen, () => setClosing(false));
  }, [isOpen, clicked, node.url]);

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
  const content = node.html && (
    <div className={`content prose${isFolder ? " description" : ""}`} dangerouslySetInnerHTML={{ __html: node.html }} />
  );
  const metadata = node.metadata.length > 0 && (
    <dl className="metadata">
      {node.metadata.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd dangerouslySetInnerHTML={{ __html: value }} />
        </div>
      ))}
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
      <p className="original">
        <a href={node.raw ?? ""}>Original</a>
      </p>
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
        {viewer ? (
          <Editable node={node} viewer={viewer} mode={mode}>
            {body}
          </Editable>
        ) : (
          body
        )}
        {inside && (
          <ul aria-label={`Contents of ${node.url}`}>
            {inside.map((child) => (
              <Row key={child.id} node={child} />
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
