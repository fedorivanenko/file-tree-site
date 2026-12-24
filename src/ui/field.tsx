// A line on the page that turns into a field when someone clicks it.
import { type KeyboardEvent, lazy, type MouseEvent, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Block, toBlock } from "../content/document.ts";
import { baseOf } from "../content/paths.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { isPlainClick, placeCursor, saving, summonKeyboard } from "./input.ts";
import { Problem } from "./problem.tsx";
import type { Start } from "./writer.tsx";

/** Set while someone writes, with the place that was clicked, if any. */
type Writing = { at: Start } | null;

/** What opens a line: a click, or Enter once it has the focus. */
const opens = (open: (writing: Writing) => void) => ({
  "data-editable": "",
  tabIndex: 0,
  onClick: (event: MouseEvent) => {
    if (isPlainClick(event)) open({ at: { x: event.clientX, y: event.clientY } });
  },
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.target !== event.currentTarget) return;
    event.preventDefault();
    open({ at: null });
  },
});

type Props = {
  name: string;
  value: string;
  /** The page has the new value by the time this answers. */
  onSave: (value: string) => Promise<Result<unknown>>;
  /** Starts writing without a click, with the name selected but not its extension. */
  isStarted?: boolean;
  onClose?: () => void;
};

/** One line of plain text. */
export function Field({ name, value, onSave, isStarted = false, onClose }: Props) {
  const { problem, setProblem, run } = useAction();
  const [writing, setWriting] = useState<Writing>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLSpanElement>(null);
  const isOver = useRef(false);

  useLayoutEffect(() => {
    if (isStarted) setWriting({ at: null });
  }, [isStarted]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when someone starts writing
  useLayoutEffect(() => {
    if (!writing || !field.current) return;
    isOver.current = false;
    field.current.focus({ preventScroll: true });
    placeCursor(field.current, writing.at);
    if (!isStarted) return;
    // The menu of a row can be far from the name inside.
    field.current.scrollIntoView({ block: "center" });
    const text = field.current.firstChild;
    if (text) getSelection()?.setBaseAndExtent(text, 0, text, baseOf(value).length);
  }, [writing]);

  const close = () => {
    isOver.current = true;
    saving.now = Promise.resolve(true);
    setProblem(null);
    setBusy(false);
    setWriting(null);
    onClose?.();
  };
  const stop = async () => {
    // Leaving the field with a key also takes the focus away.
    if (isOver.current) return;
    const next = (field.current?.textContent ?? "").replace(/\s+/g, " ").trim();
    if (next === value) return close();
    isOver.current = true;
    setBusy(true);
    const request = run(() => onSave(next));
    saving.now = request;
    if (await request) return close();
    isOver.current = false;
    setBusy(false);
    field.current?.focus();
  };

  if (!writing) {
    return (
      <span key="read" className="field-value" data-placeholder={value ? undefined : name} {...opens(setWriting)}>
        {value}
      </span>
    );
  }
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: an input can't break into lines like the text around it */}
      <span
        key="write"
        ref={field}
        className="field-value"
        data-field=""
        role="textbox"
        tabIndex={0}
        aria-label={name}
        aria-busy={busy}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck
        enterKeyHint="done"
        onBlur={stop}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          // What can't be saved must not keep anyone here.
          if (event.key === "Escape" && problem) close();
          else stop();
        }}
      >
        {value}
      </span>
      {problem && <Problem text={problem} />}
    </>
  );
}

const LineWriter = lazy(() => import("./writer.tsx").then((module) => ({ default: module.LineWriter })));

/** The value of an attribute, which can have links. */
export function Value({ name, value, onSave, children }: { name: string; value: Block; onSave: (value: Block) => Promise<Result<unknown>>; children: ReactNode }) {
  const { problem, setProblem, run } = useAction();
  const [writing, setWriting] = useState<Writing>(null);
  const close = () => {
    saving.now = Promise.resolve(true);
    setProblem(null);
    setWriting(null);
  };
  const save = async (next: Block) => {
    const request = run(() => onSave(next));
    saving.now = request;
    if (!(await request)) return false;
    close();
    return true;
  };
  if (!writing) {
    return (
      <span
        className="field-value"
        {...opens((next) => {
          summonKeyboard();
          setWriting(next);
        })}
      >
        {children}
      </span>
    );
  }
  return (
    <>
      <Suspense fallback={children}>
        <LineWriter name={name} value={value} start={writing.at} hasFailed={problem !== null} onSave={save} onClose={close}>
          {children}
        </LineWriter>
      </Suspense>
      {problem && <Problem text={problem} />}
    </>
  );
}

/** The last line of the attributes, for adding one. */
export function NewAttribute({ onSave }: { onSave: (name: string, value: Block) => Promise<Result<unknown>> }) {
  const { busy, problem, setProblem, run } = useAction();
  const [text, setText] = useState<string | null>(null);
  const stop = () => {
    setText(null);
    setProblem(null);
  };
  const [, name = "", value = ""] = /^([^:]+):(.+)$/s.exec(text ?? "")?.map((part) => part.trim()) ?? [];
  const isWhole = name !== "" && value !== "";
  const add = async () => {
    if (busy) return;
    if (!text?.trim()) return stop();
    if (!isWhole) return setProblem("Write it as name: value");
    const request = run(() => onSave(name, toBlock(value)));
    saving.now = request;
    if (await request) stop();
  };
  if (text === null) {
    return (
      <button type="button" className="new-attribute" onClick={() => setText("")}>
        [+ attribute]
      </button>
    );
  }
  return (
    <form
      className="new-attribute"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: someone has just asked for it
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          if (isWhole && !problem) add();
          else {
            saving.now = Promise.resolve(true);
            stop();
          }
        }}
        onBlur={add}
        placeholder="name: value"
        aria-label="New attribute, as name: value"
        autoComplete="off"
        enterKeyHint="done"
      />
      {problem && <Problem text={problem} />}
    </form>
  );
}
