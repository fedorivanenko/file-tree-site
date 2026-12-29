// A text that saves itself while someone is typing.
import { useEffect, useLayoutEffect, useState } from "react";
import type { Saved } from "../content/changes.ts";
import { isDocument, type Block, type Document } from "../content/document.ts";
import type { EditorNode } from "../content/tree.ts";
import type { Commands } from "./commands.ts";

/** At most this long after a key, the text is on the server. */
const SAVE_AFTER = 800;
const RETRY_AFTER = 5000;

export type SaveState = "saving" | "saved" | "offline" | "unsaved" | null;
type Conflict = Extract<Saved, { saved: false }>;
const isSame = (a: Block[], b: Block[]) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function useDraft({ id, state }: EditorNode, text: Document, saveBody: Commands["saveBody"], viewer: string) {
  // Tab-scoped so independent tabs cannot erase each other's pending changes.
  const key = JSON.stringify(["draft", viewer, id]);
  const [recovery, setRecovery] = useState<Block[] | null>(null);
  const [initial] = useState(text.content);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (isDocument(value)) {
        if (!isSame(value.content, initial)) setRecovery(value.content);
        else sessionStorage.removeItem(key);
      }
    } catch {
      setStorageError(true);
    }
  }, [key, initial]);
  const remember = (content: Block[] | null) => {
    try {
      if (content) sessionStorage.setItem(key, JSON.stringify({ attributes: [], content }));
      else sessionStorage.removeItem(key);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  };
  /** What the editor starts with. It starts again when `round` changes. */
  const [start, setStart] = useState(() => ({ body: text.content, round: 0 }));
  const [status, setStatus] = useState<SaveState>(null);
  useEffect(() => {
    if (status !== "saved") return;
    const timer = window.setTimeout(() => setStatus(null), 1200);
    return () => window.clearTimeout(timer);
  }, [status]);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  /** What the timers and requests need, which outlive a render. */
  const [work] = useState(() => ({
    body: text.content,
    /** The last one that the server has. */
    saved: text.content,
    /** The same as the server gave it back, where links can be written in another way. */
    known: text.content,
    edits: state.edits,
    keep: false,
    isBlocked: false,
    sending: null as Promise<boolean> | null,
    timer: 0,
  }));

  const restart = (body: Block[]) => {
    Object.assign(work, { body, saved: body, known: body });
    setStart(({ round }) => ({ body, round: round + 1 }));
  };

  const send = async (): Promise<boolean> => {
    setStatus("saving");
    const { body, keep } = work;
    const result = await saveBody(id, work.edits, body, keep).catch(() => null);
    if (!result?.ok) {
      setStatus(navigator.onLine ? "unsaved" : "offline");
      setProblem(result ? result.problem : "Not saved: the site can't be reached. Trying again.");
      work.timer = window.setTimeout(save, RETRY_AFTER);
      return false;
    }
    setProblem(null);
    const { value } = result;
    if (!value.saved) {
      // Only an attribute was changed in the meantime. That is no conflict.
      if (isSame(value.text.content, work.known)) {
        work.edits = value.edits;
        return send();
      }
      work.isBlocked = true;
      setStatus("unsaved");
      setConflict(value);
      return false;
    }
    if (body === work.body) remember(null);
    setStatus(body === work.body ? "saved" : "saving");
    Object.assign(work, { saved: body, known: value.text === null ? body : value.text.content, edits: value.edits, keep: false });
    return true;
  };

  /** Resolves when everything typed so far is saved, or with false if that failed. */
  const save = async (): Promise<boolean> => {
    clearTimeout(work.timer);
    work.timer = 0;
    while (work.sending) await work.sending;
    if (work.body === work.saved) return true;
    if (work.isBlocked) return false;
    work.sending = send().finally(() => (work.sending = null));
    const isDone = await work.sending;
    return isDone && (work.body === work.saved || save());
  };

  const write = (next: Block[]) => {
    work.body = next;
    remember(next);
    setStatus(navigator.onLine ? "saving" : "offline");
    // Not started again with every key, or it would wait for a pause.
    if (!work.timer) work.timer = window.setTimeout(save, SAVE_AFTER);
  };

  const resolve = (choice: "mine" | "theirs") => {
    if (!conflict) return;
    const theirs = conflict.text.content;
    Object.assign(work, { edits: conflict.edits, isBlocked: false });
    setConflict(null);
    setStatus(null);
    if (choice === "theirs") {
      remember(null);
      return restart(theirs);
    }
    // The editor starts again after the choice, with what was written.
    Object.assign(work, { known: theirs, saved: theirs, keep: true });
    setStart(({ round }) => ({ body: work.body, round: round + 1 }));
    save();
  };

  // The text was changed somewhere else: in the history, or by someone else.
  useLayoutEffect(() => {
    if (work.sending || work.isBlocked) return;
    const isKnown = isSame(text.content, work.known);
    // Or only an attribute was, and the text goes on from there.
    if (isKnown || work.body === work.saved) work.edits = state.edits;
    if (isKnown || work.body !== work.saved) return;
    restart(text.content);
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for every entry; `save` only uses `work`
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && save();
    const onLeave = (event: BeforeUnloadEvent) => {
      if (work.body === work.saved) return;
      save();
      event.preventDefault();
    };
    const retry = () => void save();
    addEventListener("online", retry);
    document.addEventListener("visibilitychange", onHide);
    addEventListener("beforeunload", onLeave);
    return () => {
      removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", onHide);
      removeEventListener("beforeunload", onLeave);
      save();
    };
  }, [id]);

  const recover = (restore: boolean) => {
    if (restore && recovery) {
      setStart(({ round }) => ({ body: recovery, round: round + 1 }));
      work.keep = true;
      write(recovery);
    } else remember(null);
    setRecovery(null);
  };
  return { recovery, recover, storageError, start, status, problem, conflict, write, save, resolve };
}
