// Everything that people who edit can do with entries, and what they are writing in.
import { useRouter } from "@tanstack/react-router";
import { type RefObject, useEffect, useRef, useState } from "react";
import { canChange, canPublish } from "../auth/roles.ts";
import type { Block } from "../content/document.ts";
import type { EditorNode, Node } from "../content/tree.ts";
import * as api from "../server/api.ts";
import type { Result, SiteData } from "../server/api.ts";
import { isWithin } from "./address.ts";
import { finishLine } from "./input.ts";
import type { Place } from "./place.ts";
import { reload, shown } from "./shown.ts";
import type { Start } from "./writer.tsx";

export type Viewer = NonNullable<SiteData["viewer"]>;

/** What was just deleted, as long as that can be undone right away. */
type Removed = { id: string; name: string; url: string; wasOpen: boolean };

/** Saves the text that is open. False if that failed, and then it has to stay. */
export type Finish = RefObject<(() => Promise<boolean>) | null>;

export type Desk = ReturnType<typeof createDesk>;

type Parts = {
  site: SiteData & { isEditing: true };
  place: Place;
  /** What changes next happens at once, without motion. */
  jump: () => void;
  showRow: (url: string) => void;
  writing: ReturnType<typeof useWriting>;
  /** Reads the site again, and waits until the page shows it. */
  refresh: () => Promise<void>;
};

const isTextual = ({ kind }: Node) => kind === "folder" || kind === "note" || kind === "text";

/** What is open for writing. It outlives a switch of the mode, unlike a desk. */
function useWriting() {
  const [text, setText] = useState<{ id: string; start: Start } | null>(null);
  const [past, setPast] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const finish: Finish = useRef(null);

  /** Saves everything. False if something could not be saved. */
  const save = async () => (await finishLine()) && ((await finish.current?.()) ?? true);
  return {
    text,
    past,
    naming,
    removed,
    finish,
    setText,
    setPast,
    setNaming,
    setRemoved,
    save,
    /** Saves and closes everything. */
    stop: async () => {
      if (!(await save())) return false;
      setText(null);
      setPast(null);
      setNaming(null);
      return true;
    },
  };
}

const UNSAVED: Result<never> = { ok: false, problem: "What you wrote could not be saved, so nothing else was done." };
const GONE: Result<never> = { ok: false, problem: "This no longer exists. Reload the page." };
const DONE: Result<undefined> = { ok: true, value: undefined };

/**
 * Every command answers with a Result, and the page shows what it did by then.
 * Nobody else has to save, count edits or read the site again.
 */
function createDesk({ site, place, jump, showRow, writing, refresh }: Parts) {
  const { viewer } = site;
  const { text, past, naming, removed, setText, setPast, setNaming, setRemoved } = writing;

  async function change<T>(request: () => Promise<Result<T>>, then?: (value: T) => unknown): Promise<Result<T>> {
    const result = await request();
    if (!result.ok) return result;
    await then?.(result.value);
    await refresh();
    return result;
  }
  /** For commands on an entry as a whole: what is being written in it comes first. */
  async function after<T>(node: EditorNode, work: (now: EditorNode) => Promise<Result<T>>): Promise<Result<T>> {
    if (!(await writing.save())) return UNSAVED;
    const written = text && [site.root, ...site.nodes].find(({ id }) => id === text.id);
    if (written && isWithin(written.url, node.url)) setText(null);
    // Saving has counted up its edits.
    const now = [shown.site?.root, ...(shown.site?.nodes ?? [])].find((each) => each?.id === node.id);
    return now?.state ? work(now) : GONE;
  }
  const folderOf = (node: Node) => site.nodes.find(({ url }) => url === node.parent) ?? site.root;
  /** Opens an entry without motion. */
  const reveal = ({ url }: Node) => {
    if (url === "/" || place.isOpen(url)) return;
    jump();
    return place.show(url);
  };

  return {
    viewer,
    text,
    past,
    naming,
    removed,
    finish: writing.finish,
    /** Only editors can take things out of the trash again. */
    canUndo: canPublish(viewer.role),

    /** What this person can do with an entry. The server checks it again. */
    can: (node: EditorNode) => {
      const isTop = node.url === "/";
      const isOwn = canChange(viewer.role, node.state);
      const isEditor = canPublish(viewer.role);
      return { write: isOwn && isTextual(node), move: isOwn && !isTop, publish: isEditor, hide: isEditor && !isTop, history: isTextual(node) };
    },
    /** Where an entry can move to, in the order of the tree. */
    foldersFor: (node: Node) =>
      [site.root, ...site.nodes]
        .filter(({ kind, url }) => kind === "folder" && !(node.kind === "folder" && isWithin(url, node.url)))
        .map((folder) => ({ folder, isHere: folder.url === node.parent })),

    write: async (node: Node, start: Start) => {
      if (!(await writing.save())) return UNSAVED;
      setText({ id: node.id, start });
      return DONE;
    },
    closeText: (node: Node) => setText((now) => (now?.id === node.id ? null : now)),
    startNaming: async (node: Node) => {
      if (!(await writing.stop())) return UNSAVED;
      await reveal(node);
      setNaming(node.id);
      return DONE;
    },
    stopNaming: () => setNaming(null),
    openHistory: async (node: Node) => {
      if (!(await writing.stop())) return UNSAVED;
      setPast(node.id);
      await reveal(node);
      return DONE;
    },
    closeHistory: () => setPast(null),

    create: async (folder: Node, name: string, kind: "folder" | "note") => {
      const result = await change(() => api.createEntry({ data: { folder: folder.id, name, kind } }));
      if (!result.ok) return result;
      jump();
      await place.show(result.value.url);
      if (kind === "note") setText({ id: result.value.id, start: null });
      return result;
    },
    setAttribute: (node: Node, name: string, value: Block) => change(() => api.setAttribute({ data: { id: node.id, name, value } })),
    rename: (node: Node, name: string) =>
      change(
        () => api.renameEntry({ data: { id: node.id, name } }),
        (placed) => {
          jump();
          return place.follow(node, placed, folderOf(node));
        },
      ),
    move: (node: EditorNode, folder: Node) =>
      after(node, () =>
        change(
          () => api.moveEntry({ data: { id: node.id, folder: folder.id } }),
          async (placed) => {
            jump();
            await place.follow(node, placed, folder);
            showRow(placed.url);
          },
        ),
      ),
    publish: (node: EditorNode) => after(node, ({ id, state }) => change(() => api.publishEntry({ data: { id, edits: state.edits } }))),
    hide: (node: EditorNode) => after(node, ({ id }) => change(() => api.hideEntry({ data: { id } }))),
    discard: (node: EditorNode) => after(node, ({ id, state }) => change(() => api.discardDraft({ data: { id, edits: state.edits } }))),
    reuse: (node: EditorNode, version: number) => after(node, ({ id, state }) => change(() => api.reuseVersion({ data: { id, version, edits: state.edits } }))),
    remove: (node: EditorNode) =>
      after(node, ({ id, name, url }) => {
        const wasOpen = place.isOpen(url);
        return change(
          () => api.removeEntry({ data: { id } }),
          () => {
            setRemoved({ id, name, url, wasOpen });
            jump();
            return place.leave(url);
          },
        );
      }),
    /** Takes back the last `remove`. */
    undo: async () => {
      if (!removed) return DONE;
      const { id, url, wasOpen } = removed;
      const result = await change(() => api.restoreEntry({ data: { id } }));
      if (!result.ok) return result;
      setRemoved(null);
      jump();
      if (wasOpen) await place.show(url);
      showRow(url);
      return DONE;
    },
    forgetRemoved: () => setRemoved(null),
  };
}

/** The desk, which only is there in edit, and `stop`, which saves and closes what is open on it. */
export function useDesk(site: SiteData, place: Place, jump: () => void, showRow: (url: string) => void) {
  const router = useRouter();
  const writing = useWriting();
  const refresh = () => reload(router);
  const desk = site.isEditing ? createDesk({ site, place, jump, showRow, writing, refresh }) : null;

  // Closing the entry closes its text.
  const written = writing.text && site.nodes.find(({ id }) => id === writing.text?.id);
  const opened = written && place.open.has(written.url) ? written.id : null;
  const before = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the entry closes
  useEffect(() => {
    // The text of something new is there a moment before its entry opens.
    const isClosed = opened === null && before.current !== null && before.current === written?.id;
    before.current = opened;
    if (isClosed && written) writing.save().then((isDone) => isDone && desk?.closeText(written));
  }, [opened]);

  return { desk, stop: writing.stop };
}
