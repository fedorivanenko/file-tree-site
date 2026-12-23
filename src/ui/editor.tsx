// The tools below an entry, for people who are logged in.
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  createEntry,
  getHistory,
  moveEntry,
  publishEntry,
  readEntry,
  readVersion,
  removeEntry,
  type SiteData,
  saveEntry,
} from "../server/api.ts";
import type { Saved } from "../content/changes.ts";
import { canChange, canPublish } from "../auth/roles.ts";
import type { Node } from "../content/tree.ts";
import { useAction } from "./action.ts";
import { sendFile } from "./upload.ts";

type Draft = { source: string; version: number };
type Panel =
  | { name: "edit"; draft: Draft }
  | { name: "new"; kind: "note" | "folder" }
  | { name: "move" }
  | { name: "delete" }
  | { name: "history"; versions: { version: number; savedAt: number; savedBy: string }[] };

/** What the switch between editing and preview needs from the entries. */
export type Mode = {
  isPreview: boolean;
  /** The texts in all open editors, by entry id. */
  texts: Map<string, string>;
};

type Props = { node: Node; viewer: NonNullable<SiteData["viewer"]>; mode: Mode; children?: ReactNode };

export function Editable({ node, viewer, mode, children }: Props) {
  const router = useRouter();
  const { busy, problem, setProblem, run } = useAction();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const { id, path } = node;
  const isRoot = path === "";
  const isFolder = node.kind === "folder";
  const isText = isFolder || node.kind === "note";
  const mayChange = canChange(viewer.role, node);
  const close = () => {
    setPanel(null);
    setProblem(null);
  };
  const open = (next: Panel) => {
    setProblem(null);
    setPanel(next);
  };
  const go = async (url: string) => {
    await router.navigate({ href: url });
    await router.invalidate();
  };

  const edit = async () => {
    const read = await run(() => readEntry({ data: { id } }), false);
    if (read) open({ name: "edit", draft: read.value });
  };
  const showHistory = async () => {
    const read = await run(() => getHistory({ data: { id } }), false);
    if (read) open({ name: "history", versions: read.value });
  };
  const editVersion = async (version: number) => {
    // An old text on top of the current version, so that saving it is a new one.
    const [old, now] = [
      await run(() => readVersion({ data: { id, version } }), false),
      await run(() => readEntry({ data: { id } }), false),
    ];
    if (old && now) open({ name: "edit", draft: { source: old.value, version: now.value.version } });
  };
  const create = async (name: string, kind: "note" | "folder") => {
    const file = kind === "folder" ? `${name.replace(/\/+$/, "")}/` : /\.(md|txt)$/i.test(name) ? name : `${name}.md`;
    const created = await run(() => createEntry({ data: { path: path + file } }));
    if (!created) return;
    close();
    await go(created.value);
  };
  const move = async (to: string) => {
    const moved = await run(() => moveEntry({ data: { id, path: to } }), false);
    if (!moved) return;
    close();
    // A file has no page of its own to go to.
    await go(node.kind === "file" ? "/" : moved.value);
  };
  const upload = async (files: FileList | null) => {
    for (const file of files ?? []) {
      const show = (percent: number) => setProgress(`uploading ${file.name} ${percent}%`);
      show(0);
      if (!(await run(() => sendFile(path, file, viewer.largest, show)))) break;
    }
    setProgress(null);
    if (picker.current) picker.current.value = "";
  };

  if (panel?.name === "edit") {
    return (
      <>
        {mode.isPreview && children}
        <Editor key={panel.draft.version} node={node} draft={panel.draft} mode={mode} onClose={close} />
      </>
    );
  }
  // This component stays, so an unfinished answer is still there afterwards.
  if (mode.isPreview) return children;

  const tool = (label: string, onClick: () => void, title?: string) => (
    <button type="button" disabled={busy} onClick={onClick} title={title}>
      [{label}]
    </button>
  );

  return (
    <>
      {children}
      <div className="tools">
        {isText && mayChange && tool("edit", edit)}
        {!isRoot &&
          canPublish(viewer.role) &&
          tool(node.published ? "hide" : "publish", () => run(() => publishEntry({ data: { id, published: !node.published } })))}
        {isFolder && tool("+ note", () => open({ name: "new", kind: "note" }))}
        {isFolder && tool("+ folder", () => open({ name: "new", kind: "folder" }))}
        {isFolder && tool("upload", () => picker.current?.click(), "Images, videos and other files")}
        {!isRoot && mayChange && tool("move", () => open({ name: "move" }), "Rename, or move to another folder")}
        {isText && tool("history", showHistory)}
        {!isRoot && mayChange && tool("delete", () => open({ name: "delete" }))}
        {isFolder && <input ref={picker} type="file" multiple hidden onChange={(event) => upload(event.target.files)} />}
        {progress && <output>{progress}</output>}
        {problem && <Problem text={problem} />}
      </div>
      {panel?.name === "new" && (
        <Line
          label={`${panel.kind === "note" ? "New note" : "New folder"} in /${path}`}
          action="create"
          busy={busy}
          onSubmit={(name) => create(name, panel.kind)}
          onCancel={close}
        />
      )}
      {panel?.name === "move" && (
        <Line label="New path" value={path} action="move" busy={busy} onSubmit={move} onCancel={close} />
      )}
      {panel?.name === "delete" && (
        <div className="tools">
          <span>Move {isFolder ? `${node.name} and everything in it` : node.name} to the trash?</span>
          {tool("delete", async () => {
            // The folder around it stays open.
            const parent = node.parent;
            if (await run(() => removeEntry({ data: { id } }), false)) await go(parent);
          })}
          {tool("cancel", close)}
        </div>
      )}
      {panel?.name === "history" && (
        <div className="tools versions">
          {panel.versions.map(({ version, savedAt, savedBy }) => (
            <div key={version}>
              <span>
                {version} {new Date(savedAt).toLocaleString()} {savedBy}
              </span>{" "}
              {mayChange && tool("open", () => editVersion(version), "Opens in the editor. Nothing changes until you save.")}
            </div>
          ))}
          {tool("close", close)}
        </div>
      )}
    </>
  );
}

const Problem = ({ text }: { text: string }) => (
  <span className="problem" role="alert">
    {text}
  </span>
);

type LineProps = {
  label: string;
  value?: string;
  action: string;
  busy: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
};

/** A one-line question. */
function Line({ label, value = "", action, busy, onSubmit, onCancel }: LineProps) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <form
      className="tools"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) onSubmit(text.trim());
      }}
      onKeyDown={(event) => event.key === "Escape" && onCancel()}
    >
      <label>
        {label}: <input ref={input} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} />
      </label>
      <button type="submit" disabled={busy}>
        [{action}]
      </button>
      <button type="button" onClick={onCancel}>
        [cancel]
      </button>
    </form>
  );
}

type EditorProps = { node: Node; draft: Draft; mode: Mode; onClose: () => void };

/** Only hidden during a preview, which keeps the text, the cursor and what can be undone. */
function Editor({ node, draft, mode: { isPreview, texts }, onClose }: EditorProps) {
  const { busy, problem, run } = useAction();
  const [source, setSource] = useState(draft.source);
  const [version, setVersion] = useState(draft.version);
  const [conflict, setConflict] = useState<Extract<Saved, { saved: false }> | null>(null);
  const [isLeaving, setLeaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const isChanged = source !== draft.source;

  useEffect(() => {
    if (!isPreview) field.current?.focus({ preventScroll: true });
  }, [isPreview]);

  useEffect(() => {
    texts.set(node.id, source);
    return () => void texts.delete(node.id);
  }, [texts, node.id, source]);

  useEffect(() => {
    if (!isChanged) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [isChanged]);

  const save = async () => {
    if (busy) return;
    const result = await run(() => saveEntry({ data: { id: node.id, version, source } }));
    if (!result) return field.current?.focus({ preventScroll: true });
    if (result.value.saved) onClose();
    else setConflict(result.value);
  };
  const cancel = () => (isChanged && !isLeaving ? setLeaving(true) : onClose());

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the field and buttons inside
    <div
      className="editor"
      hidden={isPreview}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault();
          if (!conflict) save();
        } else if (event.key === "Escape") cancel();
      }}
    >
      <textarea
        ref={field}
        value={source}
        aria-label={`Text of ${node.name || "the front page"}`}
        spellCheck
        onChange={(event) => {
          setSource(event.target.value);
          setLeaving(false);
        }}
      />
      <div className="tools">
        <button type="button" disabled={busy || conflict !== null} onClick={save}>
          [save]
        </button>
        <button type="button" onClick={cancel}>
          {isLeaving ? "[discard changes]" : "[cancel]"}
        </button>
        {busy && <span>saving</span>}
        {problem && <Problem text={problem} />}
      </div>
      {conflict && (
        <div className="conflict">
          <Problem text={`${conflict.updatedBy} saved this while you were editing. Their text:`} />
          <pre>{conflict.source}</pre>
          <div className="tools">
            <button
              type="button"
              onClick={() => {
                setVersion(conflict.version);
                setConflict(null);
              }}
            >
              [keep mine]
            </button>
            <button
              type="button"
              onClick={() => {
                setSource(conflict.source);
                setVersion(conflict.version);
                setConflict(null);
              }}
            >
              [use theirs]
            </button>
            <span>Nothing is saved until you press [save]. The history keeps both.</span>
          </div>
        </div>
      )}
    </div>
  );
}
