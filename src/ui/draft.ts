// A text that saves itself while someone is typing.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { Saved } from "../content/changes.ts";
import { readEntry, saveDraft } from "../server/api.ts";

/** At most this long after a key, the text is on the server. */
const SAVE_AFTER = 800;
/** The page behind the editor follows once typing pauses. */
const REFRESH_AFTER = 1000;
const RETRY_AFTER = 5000;

type Conflict = Extract<Saved, { saved: false }>;

export function useDraft(id: string) {
  const router = useRouter();
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  /** What the timers and requests need, which outlive a render. */
  const [work] = useState(() => ({
    text: "",
    saved: "",
    edits: 0,
    keep: false,
    isBlocked: false,
    isStale: false,
    sending: null as Promise<boolean> | null,
    saveTimer: 0,
    refreshTimer: 0,
  }));

  const refresh = () => {
    clearTimeout(work.refreshTimer);
    work.isStale = false;
    return router.invalidate();
  };

  const send = async (): Promise<boolean> => {
    const { text: source, edits, keep } = work;
    const result = await saveDraft({ data: { id, edits, source, keep } }).catch(() => null);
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
    Object.assign(work, { saved: source, edits: result.value.edits, keep: false, isStale: true });
    clearTimeout(work.refreshTimer);
    work.refreshTimer = window.setTimeout(refresh, REFRESH_AFTER);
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

  const write = (next: string) => {
    work.text = next;
    setText(next);
    // Not started again with every key, or it would wait for a pause.
    if (!work.saveTimer) work.saveTimer = window.setTimeout(save, SAVE_AFTER);
  };

  const resolve = (choice: "mine" | "theirs") => {
    if (!conflict) return;
    Object.assign(work, { edits: conflict.edits, saved: conflict.source, isBlocked: false, keep: true });
    setConflict(null);
    write(choice === "mine" ? work.text : conflict.source);
    save();
  };

  /** Saves, and waits until the page shows the text. False if it could not be saved. */
  const finish = async () => {
    if (!(await save())) return false;
    if (work.isStale) await refresh();
    return true;
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for every entry; `save` only uses `work`
  useEffect(() => {
    let isGone = false;
    readEntry({ data: { id } }).then(
      (read) => {
        if (isGone) return;
        if (read.ok) {
          Object.assign(work, { text: read.value.source, saved: read.value.source, edits: read.value.edits });
          setText(read.value.source);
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
      save().then(() => {
        if (work.isStale) refresh();
      });
    };
  }, [id]);

  return {
    text,
    problem,
    conflict,
    write,
    save,
    finish,
    resolve,
    /** Nothing to wait for before closing. */
    isDone: () => work.text === work.saved && !work.sending && !work.isStale,
    last: () => ({ edits: work.edits }),
  };
}
