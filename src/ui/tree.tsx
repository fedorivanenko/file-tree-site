import { labels as copyLabels } from "./labels.ts";
import { SyncNotice } from "./sync-notice.tsx";
import { DraftList } from "./draft-list.tsx";
import { TreeTools } from "./tree-tools.tsx";
import { dropFolder } from "./organize.ts";
import { Feedback } from "./feedback.tsx";
import { template } from "./template.ts";
import { Welcome } from "./welcome.tsx";
import { useTreeKeys } from "./tree-keys.ts";
import { useState, useEffect, useMemo, useRef } from "react";
import { useTreeNavigation } from "./tree-navigation.ts";
import { FEATURE_NAMES } from "../content/features.ts";
import type { SiteData } from "../server/api.ts";
import { useAction } from "./action.ts";
import { canFill } from "./address.ts";
import { type Desk, useDesk } from "./editor-session.ts";
import { Full } from "./full.tsx";
import { pointer } from "./input.ts";
import { Menu } from "./menu.tsx";
import { useMode } from "./mode.ts";
import { NewRow } from "./new-row.tsx";
import { usePlace } from "./navigation.ts";
import { Problem } from "./problem.tsx";
import { loadWriter, Row, Text, View } from "./row.tsx";
import { useRest } from "./deferred-content.ts";
import { useSearch } from "./search.ts";
import { useSite } from "./site-store.ts";
import { Shortcuts } from "./shortcuts.tsx";
import { Status } from "./status.tsx";
import { NoThemeSwitch, ThemeSwitch } from "./theme.tsx";
import { Toolbar } from "./toolbar.tsx";

export function Tree({ loaded }: { loaded: SiteData }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const { site, store } = useSite(loaded);
  const listing = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const place = usePlace(site, store);
  const { open } = place;
  const { root, viewer, features } = site;
  // What is turned off also does nothing in an old address.
  const query = features.search ? place.query : "";
  const full = place.full && canFill(features, place.full) ? place.full : null;
  const { failed, retry } = useRest(site, store, query.trim().length >= 2);
  const search = useSearch(site, query, place.result, listing);
  const children = useMemo(() => Map.groupBy(site.nodes, ({ parent }) => parent), [site]);

  const { pending, type, step, jump, showRow, onClick, revealed, motion, fill } = useTreeNavigation(site, place, search, listing, store.loadBranch);
  const { desk, stop } = useDesk(site, store, place, jump, showRow);
  const mode = useMode(site.isEditing, store, listing, async () => {
    jump();
    return stop();
  });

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

  useTreeKeys(input, listing, search, step, full, Boolean(viewer), mode.toggle);

  const view: View = {
    features,
    desk,
    children,
    open,
    revealed,
    result: { url: search.current, line: search.line },
    motion,
    fill,
  };
  const status = !search.searching
    ? query.trim()
      ? copyLabels.short
      : null
    : search.count
      ? `${search.index + 1}/${search.count}`
      : search.isComplete && (!site.isPartial || site.indexed)
        ? copyLabels.none
        : failed
          ? copyLabels.incomplete
          : copyLabels.loading;

  return (
    <>
      {/* The rows and links inside work with the keyboard by themselves. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
      <main
        data-features={FEATURE_NAMES.filter((name) => features[name]).join(" ")}
        onClick={onClick}
        onPointerDownCapture={(event) => void (pointer.type = event.pointerType)}
      >
        {features.theme ? <ThemeSwitch /> : <NoThemeSwitch />}
        {desk && <Welcome user={desk.viewer.id} />}
        {site.isEditing && <SyncNotice store={store} stale={!!site.outOfSync} version={site.version} save={stop} />}
        {desk && (
          <DraftList
            site={site}
            show={(url) => {
              if (url === "/") window.scrollTo(0, 0);
              else void place.show(url).then(() => showRow(url));
            }}
          />
        )}
        {desk && (
          <datalist id="internal-links">
            {site.nodes.map((node) => (
              <option key={node.id} value={node.url}>
                {node.title}
              </option>
            ))}
          </datalist>
        )}
        <div className="root" {...dropFolder(desk, root)}>
          {desk && root.state && <Status node={root} desk={desk} />}
          {desk && root.state && <Menu node={root} desk={desk} />}
          <Text node={root} desk={desk} isOpen className="prose intro" />
        </div>
        {!features.search && viewer && <Shortcuts search={false} editor />}
        {features.search && (
          <search className="search">
            <label>
              <span aria-hidden="true">{template.keys.search}</span>
              <input
                ref={input}
                disabled={!ready}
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
                placeholder={copyLabels.search.toLowerCase()}
                aria-label={copyLabels.search}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="go"
              />
            </label>
            {search.count > 1 && (
              <button type="button" aria-label={copyLabels.previous} onClick={() => step(-1)}>
                ↑
              </button>
            )}
            <output>
              {status}
              {search.count > 0 && <span>{search.count === 1 ? " " + copyLabels.result : " " + copyLabels.results}</span>}
            </output>
            {search.count > 1 && (
              <button type="button" aria-label={copyLabels.next} onClick={() => step(1)}>
                ↓
              </button>
            )}
            <button
              className="clear"
              type="button"
              aria-label={copyLabels.clear}
              onClick={() => {
                type("");
                input.current?.focus();
              }}
            >
              [x]
            </button>
            <Shortcuts search editor={Boolean(viewer)} />
          </search>
        )}
        {search.searching && site.isPartial && !site.indexed && !failed && <span role="status">{copyLabels.fetching}</span>}
        {search.count > 1 && (
          <details className="results">
            <summary>
              {copyLabels.more} ({search.count})
            </summary>
            <ol>
              {search.overview.map(({ url, sample }, i) => (
                <li key={url}>
                  <button
                    type="button"
                    aria-current={i === search.index ? "true" : undefined}
                    onClick={(event) => {
                      event.currentTarget.closest("details")?.removeAttribute("open");
                      step(i - search.index);
                      input.current?.focus({ preventScroll: true });
                    }}
                  >
                    {url} — {sample}
                  </button>
                </li>
              ))}
            </ol>
          </details>
        )}
        {failed && search.searching && (
          <p role="alert">
            {copyLabels.failed}{" "}
            <button type="button" onClick={retry}>
              [{copyLabels.retry}]
            </button>
          </p>
        )}
        {search.searching && !search.count && search.isComplete && (!site.isPartial || site.indexed) && <p>{copyLabels.hint}</p>}
        {!site.nodes.length && <p>{desk ? "Use [+ file] to create your first note. End a name with / to create a folder." : copyLabels.first}</p>}
        <TreeTools site={site} store={store} place={place} />
        <View value={view}>
          <ul aria-busy={pending > 0 || undefined} ref={listing} className="listing" aria-label="Contents of /" data-searching={search.searching || undefined}>
            {children.get("/")?.map((node) => (
              <Row key={node.id} node={node} />
            ))}
            {desk && <NewRow folder={root} desk={desk} />}
          </ul>
        </View>
        {full && <Full key={full} url={full} node={site.nodes.find(({ url, raw }) => full === url || full === raw)} onClose={place.leaveFull} />}
      </main>
      {pending > 0 && (
        <span className="notice" role="status">
          Loading entry…
        </span>
      )}
      <Feedback />
      {desk?.panels.removed && <Undo key={desk.panels.removed.id} name={desk.panels.removed.name} desk={desk} />}
      {viewer && <Toolbar viewer={viewer} isPreview={!site.isEditing} busy={mode.busy} problem={mode.problem} onSwitch={mode.toggle} />}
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
