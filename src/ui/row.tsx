import { labels as copyLabels } from "./labels.ts";
import { dragSource, dropFolder } from "./organize.ts";
import { Outline } from "./outline.tsx";
// One entry of the tree: its row, and what is inside once it is open.
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { visibleAttribute } from "../content/metadata.ts";
import { toBlock } from "../content/document.ts";
import type { Features } from "../content/features.ts";
import type { EditorNode, Node } from "../content/tree.ts";
import type { Desk } from "./editor-session.ts";
import { Field, NewAttribute, RemoveAttribute, Value } from "./field.tsx";
import { based } from "../content/paths.ts";
import { canFill, fullOf } from "./address.ts";
import { History } from "./history.tsx";
import { Icon, type IconName } from "./icon.tsx";
import { copyLink } from "./input.ts";
import { Menu } from "./menu.tsx";
import { isMotionReduced, play } from "./motion.ts";
import { NewRow } from "./new-row.tsx";
import { SaveScope, Status } from "./status.tsx";

/** Large, and only for people who write. */
export const loadWriter = () => import("./writer.tsx");
const Writer = lazy(loadWriter);

export type View = {
  features: Features;
  /** Only while editing. */
  desk: Desk | null;
  /** By the address of the folder around them. */
  children: Map<string, Node[]>;
  open: Set<string>;
  pending: string[];
  /** Folders that are only open because the current result is inside. */
  revealed: Set<string>;
  /** The search result that is shown now, with the line that matched. */
  result: { url?: string; line: string | null };
  /** The entry that was just clicked. Only that one moves; others jump. */
  motion: { clicked: string | null; closing: string | null; finishClosing: () => void };
  /** Opens something in a dialog. */
  fill: (url: string) => void;
};
export const View = createContext<View | null>(null);

/**
 * The text of an entry. For people who can write in it, it is an editor as soon as
 * it is open. Until that is ready, and for everyone else, it is the rendered text.
 */
export function Text({ node, desk, isOpen, className }: { node: Node; desk: Desk | null; isOpen: boolean; className: string }) {
  // Only browsers have editors. Once there, one stays, also with what it could not save yet.
  const [isLive, setLive] = useState(false);
  useEffect(() => {
    if (isOpen) setLive(true);
  }, [isOpen]);
  const own = node.state ? node : null;
  const text = desk && own && desk.can(own).write ? own.state.text : null;
  if (desk && own && desk.panels.isOpen("history", node)) return <History node={own} desk={desk} />;
  if (!node.html && text === null) return null;
  const rendered = (
    <div
      data-search-body=""
      className={className}
      data-placeholder={node.html ? undefined : node.kind === "folder" ? "[+ description]" : "text"}
      dangerouslySetInnerHTML={{ __html: node.html }}
    />
  );
  if (!desk || !own || text === null || !isLive)
    return !desk && isOpen && node.kind === "note" ? (
      <>
        <Outline key={node.html} />
        {rendered}
      </>
    ) : (
      rendered
    );
  return (
    <Suspense fallback={rendered}>
      <Writer node={own} text={text} desk={desk} className={className}>
        {rendered}
      </Writer>
    </Suspense>
  );
}

function iconOf({ kind, name }: Node): IconName {
  if (kind === "image") return "image";
  if (kind === "note") return "document";
  if (kind === "video") return "movie";
  if (kind === "audio") return "music";
  return /\.(json|csv|xml|ya?ml)$/i.test(name) ? "data" : "code";
}

/** In the place where editors have the menu, which can do the same. */
function Tools({ node, onFill, canCopy }: { node: Node; onFill?: () => void; canCopy: boolean }) {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [isCopied]);
  if (!onFill && !canCopy) return null;
  const label = isCopied ? "Link copied" : `Copy link to ${node.name}`;
  return (
    <span className="actions copy" data-tool="">
      {onFill && (
        <button type="button" aria-label={`Open ${node.name} in a pop-up`} title="Open in a pop-up" onClick={onFill}>
          <Icon name="full" />
        </button>
      )}
      {canCopy && (
        <button type="button" aria-label={label} title={label} onClick={async () => setCopied(await copyLink(node.url))}>
          <Icon name={isCopied ? "done" : "link"} />
        </button>
      )}
    </span>
  );
}

const NameField = ({ node, desk, isStarted }: { node: Node; desk: Desk; isStarted: boolean }) => (
  <>
    <Field
      desk={desk}
      name="name"
      value={node.name.replace(/\/$/, "")}
      onSave={(name) => desk.commands.rename(node, name)}
      isStarted={isStarted}
      onClose={desk.panels.close}
    />
    {node.state?.published && <span className="rename-hint">Renaming changes the public address immediately.</span>}
  </>
);

export function Row({ node }: { node: Node }) {
  const view = useContext(View) as View;
  const { desk, result } = view;
  const isCurrent = result.url === node.url;
  const full = fullOf(node);
  const onFill = full && canFill(view.features, full) ? () => view.fill(full) : undefined;
  const cells = (
    <>
      <span data-search-title="" className="summary">
        {node.summary}
      </span>
      <span className="detail">{desk && node.state ? <Status node={node} desk={desk} fallback={node.detail} /> : node.detail}</span>
      {desk && node.state ? <Menu node={node} desk={desk} onFill={onFill} /> : <Tools node={node} onFill={onFill} canCopy={view.features.copyLink} />}
      {isCurrent && result.line !== null && (
        <span data-search-match="" className="match">
          {result.line}
        </span>
      )}
    </>
  );
  const name = (
    <span data-search-title="" className="name">
      {node.name}
    </span>
  );
  // The row does the same for a plain click. The link is for new tabs, crawlers and pages without scripts.
  const link = (
    <a
      data-search-title=""
      className="name"
      href={based(node.url)}
      aria-expanded={view.open.has(node.url) || view.revealed.has(node.url)}
      {...dragSource(desk, node)}
    >
      {node.name}
    </a>
  );
  const item = (
    <li
      data-url={node.url}
      data-current={isCurrent || undefined}
      data-removing={node.state?.removing || undefined}
      style={{ "--depth": node.depth } as React.CSSProperties}
    >
      {node.kind === "file" ? (
        <div data-search-row="" className="row">
          {desk?.panels.isOpen("name", node) ? (
            <span className="entry">
              <Icon name={iconOf(node)} />
              <NameField node={node} desk={desk} isStarted />
            </span>
          ) : (
            <a className="entry" href={based(node.url)} {...dragSource(desk, node)}>
              <Icon name={iconOf(node)} />
              {name}
            </a>
          )}
          {cells}
        </div>
      ) : (
        <Details node={node} view={view}>
          <span {...dropFolder(desk, node)} data-toggle="" data-search-row="" className="row">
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
              {link}
            </span>
            {cells}
          </span>
        </Details>
      )}
    </li>
  );
  return desk ? <SaveScope>{item}</SaveScope> : item;
}

/** Changes a frame outside of the page. Inside, a new address would be one more step for the back button. */
function detached(frame: HTMLIFrameElement, change: () => void) {
  const { parentNode, nextSibling } = frame;
  frame.remove();
  change();
  parentNode?.insertBefore(frame, nextSibling);
}

function Details({ node, view, children: summary }: { node: Node; view: View; children: React.ReactNode }) {
  const { desk, open, revealed, motion } = view;
  const { clicked, closing, finishClosing } = motion;
  const details = useRef<HTMLDivElement>(null);
  const isRevealed = revealed.has(node.url);
  const isOpen = open.has(node.url) || isRevealed;
  // An entry that is closing stays open in the page until its rows are gone.
  const isClosing = closing === node.url && !isOpen;

  const isWaiting = view.pending.includes(node.url) && !isOpen && !isClosing;
  const waited = useRef(isWaiting);
  const before = useRef(isOpen);
  useLayoutEffect(() => {
    const hasWaited = waited.current;
    waited.current = isWaiting;
    if (before.current === isOpen) return;
    before.current = isOpen;
    if (!details.current || clicked !== node.url || isMotionReduced()) return;
    play(details.current, isOpen, hasWaited, finishClosing);
  }, [isOpen, isWaiting, clicked, node.url, finishClosing]);

  // Videos and sounds load when their entry opens, and stop when it closes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: an edit can add one
  useEffect(() => {
    for (const media of details.current?.querySelectorAll<HTMLMediaElement>(":scope > div > .content :is(video, audio)") ?? []) {
      if (isOpen && !isRevealed) media.preload = "metadata";
      else media.pause();
    }
  }, [isOpen, isRevealed, node.html]);

  // HTML files start once they can be seen, but would go on when they no longer can. So they
  // are taken out of their frames when their entry closes, or a folder around it.
  const isShown = isOpen || isClosing;
  useEffect(() => {
    const { current } = details;
    if (!isShown || !current) return;
    for (const frame of current.querySelectorAll<HTMLIFrameElement>("iframe[data-stopped]")) {
      if (frame.closest(".branch:not([data-open])")) continue;
      detached(frame, () => {
        frame.src = frame.dataset.stopped as string;
        delete frame.dataset.stopped;
      });
    }
    return () => {
      for (const frame of current.querySelectorAll<HTMLIFrameElement>("iframe:not([data-stopped])")) {
        detached(frame, () => {
          frame.dataset.stopped = frame.src;
          delete frame.dataset.loaded;
          frame.removeAttribute("src");
        });
      }
    };
  }, [isShown]);

  const isFolder = node.kind === "folder";
  const inside = view.children.get(node.url);
  const content = <Text node={node} desk={desk} isOpen={isOpen} className={`content prose${isFolder ? " description" : ""}`} />;
  const metadata = desk && node.state && desk.can(node).move ? <Attributes node={node} desk={desk} isOpen={isOpen} /> : <Metadata node={node} />;
  return (
    <div className="branch" ref={details} data-open={isShown || undefined} data-closing={isClosing || undefined} data-revealed={isRevealed || undefined}>
      {summary}
      {isWaiting && <span className="entry-skeleton" role="status" aria-label={copyLabels.opening + " " + node.name} />}
      <div style={{ "--depth": node.depth + 1 } as React.CSSProperties}>
        {isFolder && content}
        {metadata}
        {!isFolder && content}
        {node.raw && (
          // The player of a video or sound has this link itself, once there are scripts.
          <p className="original" data-kind={node.kind}>
            <a href={based(node.raw)}>Original</a>
          </p>
        )}
        {isFolder && !inside?.length && !node.html && <p className="content">{desk ? "Add a note or upload a file below." : copyLabels.empty}</p>}
        {(inside || (isFolder && desk)) && (
          <ul aria-label={`Contents of ${node.url}`}>
            {inside?.map((child) => (
              <Row key={child.id} node={child} />
            ))}
            {isFolder && desk && <NewRow folder={node} desk={desk} />}
          </ul>
        )}
      </div>
    </div>
  );
}

export const Metadata = ({ node }: { node: Node }) =>
  node.metadata.length > 0 && (
    <dl className="metadata">
      {node.metadata.map(([label, value]) => (
        <div data-search-field="" key={label}>
          <dt>{label}</dt>
          <dd dangerouslySetInnerHTML={{ __html: value }} />
        </div>
      ))}
    </dl>
  );

/** The same for people who can change them, with the name and the summary. */
function Attributes({ node, desk, isOpen }: { node: EditorNode; desk: Desk; isOpen: boolean }) {
  // Only notes and folders have more than a name.
  const isDocument = node.kind === "folder" || node.kind === "note";
  const { text } = node.state;
  const written = (text?.attributes ?? []).filter(visibleAttribute);
  return (
    <dl className="metadata">
      <div className="own">
        <dt>Name</dt>
        <dd>
          <NameField node={node} desk={desk} isStarted={isOpen && desk.panels.isOpen("name", node)} />
        </dd>
      </div>
      {isDocument && (
        <div className="own">
          <dt>Summary</dt>
          <dd>
            <Field desk={desk} name="summary" value={node.summary} onSave={(value) => desk.commands.setAttribute(node, "summary", toBlock(value))} />
          </dd>
        </div>
      )}
      {node.metadata.map(([label, html], at) => (
        <div data-search-field="" key={label}>
          <dt>
            {label}
            <RemoveAttribute name={label} onRemove={() => desk.commands.setAttribute(node, written[at][0], toBlock(""))} />
          </dt>
          <dd>
            <Value
              desk={desk}
              isOpen={isOpen}
              name={written[at][0]}
              value={written[at][1]}
              onSave={(value) => desk.commands.setAttribute(node, written[at][0], value)}
            >
              <span dangerouslySetInnerHTML={{ __html: html }} />
            </Value>
          </dd>
        </div>
      ))}
      {isDocument && (
        <div className="own">
          <dt>
            <NewAttribute desk={desk} onSave={(name, value) => desk.commands.setAttribute(node, name, value)} />
          </dt>
        </div>
      )}
    </dl>
  );
}
