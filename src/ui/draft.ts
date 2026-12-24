// A text that saves itself while someone is typing.
import { useEffect, useRef, useState } from "react";
import type { Saved } from "../content/changes.ts";
import type { Text } from "../content/document.ts";
import { readEntry, saveDraft } from "../server/api.ts";
import type { Store } from "./site.ts";

/** At most this long after a key, the text is on the server. */
const SAVE_AFTER = 800;
const RETRY_AFTER = 5000;

type Conflict = Extract<Saved, { saved: false }>;

export function useDraft(id: string, store: Store) {
  const [text, setText] = useState<Text | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  /** What the timers and requests need, which outlive a render. */
  const [work] = useState(() => ({
    text: "" as Text,
    /** The last text that the server has. */
    saved: "" as Text,
    edits: 0,
    keep: false,
    isBlocked: false,
    sending: null as Promise<boolean> | null,
    saveTimer: 0,
  }));

  const send = async (): Promise<boolean> => {
    const { text, edits, keep } = work;
    const result = await store.change(() => saveDraft({ data: { id, edits, text, keep } })).catch(() => null);
    if (!result?.ok) {
      setProblem(result ? result.problem : "Not saved: the site can't be reached. Trying again.");
      work.saveTimer = window.setTimeout(save, RETRY_AFTER);
      return false;
    }
    setProblem(null);
    if (!result.value.saved) {
      work.isBlocked = true;
      setConflict(result.value);
      return false;
    }
    Object.assign(work, { saved: text, edits: result.value.edits, keep: false });
    return true;
  };

  /** Resolves when everything typed so far is saved, or with false if that failed. */
  const save = async (): Promise<boolean> => {
    clearTimeout(work.saveTimer);
    work.saveTimer = 0;
    while (work.sending) await work.sending;
    if (work.text === work.saved) return true;
    if (work.isBlocked) return false;
    work.sending = send();
    const isDone = await work.sending;
    work.sending = null;
    return isDone && (work.text === work.saved || save());
  };

  const write = (next: Text) => {
    work.text = next;
    setText(next);
    // Not started again with every key, or it would wait for a pause.
    if (!work.saveTimer) work.saveTimer = window.setTimeout(save, SAVE_AFTER);
  };

  const resolve = (choice: "mine" | "theirs") => {
    if (!conflict) return;
    Object.assign(work, { edits: conflict.edits, saved: conflict.text, isBlocked: false, keep: true });
    setConflict(null);
    write(choice === "mine" ? work.text : conflict.text);
    save();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for every entry; `save` only uses `work`
  useEffect(() => {
    let isGone = false;
    readEntry({ data: { id } }).then(
      (read) => {
        if (isGone) return;
        if (read.ok) {
          Object.assign(work, { text: read.value.text, saved: read.value.text, edits: read.value.edits });
          setText(read.value.text);
        } else setProblem(read.problem);
      },
      () => setProblem("The site can't be reached. Close this and try again."),
    );
    const onHide = () => document.visibilityState === "hidden" && save();
    const onLeave = (event: BeforeUnloadEvent) => {
      if (work.text === work.saved) return;
      save();
      event.preventDefault();
    };
    document.addEventListener("visibilitychange", onHide);
    addEventListener("beforeunload", onLeave);
    return () => {
      isGone = true;
      document.removeEventListener("visibilitychange", onHide);
      removeEventListener("beforeunload", onLeave);
      save();
    };
  }, [id]);

  return {
    text,
    problem,
    conflict,
    write,
    save,
    resolve,
  };
}
