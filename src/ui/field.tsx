// Lines of an entry that people can write in: its name, summary and attributes.
// They save themselves when someone leaves them.
import { lazy, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Block, toBlock } from "../content/document.ts";
import { baseOf } from "../content/paths.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { Icon } from "./icon.tsx";
import { Problem } from "./problem.tsx";

/** The page has the new value by the time this answers. */
type Save<T> = (value: T) => Promise<Result<unknown>>;

/** Lets the desk save something before it does anything else. `save` answers with false if that failed. */
export function useSaver(desk: Desk, save: () => Promise<boolean>) {
  const latest = useRef(save);
  latest.current = save;
  const { addSaver } = desk;
  useEffect(() => addSaver(() => latest.current()), [addSaver]);
}

/** Saves one line. `read` answers with null if there is nothing new in it. */
export function useLine<T>(desk: Desk, read: () => T | null, onSave: Save<T>) {
  const { busy, problem, setProblem, run } = useAction();
  const sending = useRef<Promise<boolean> | null>(null);
  const save = async (): Promise<boolean> => {
    while (sending.current) await sending.current;
    const next = read();
    if (next === null) return true;
    sending.current = run(() => onSave(next)).then((result) => result !== undefined);
    const isSaved = await sending.current;
    sending.current = null;
    return isSaved;
  };
  useSaver(desk, save);
  return { busy, problem, setProblem, save };
}

type FieldProps = {
  desk: Desk;
  name: string;
  value: string;
  onSave: Save<string>;
  /** Starts writing without a click, with the name selected but not its extension. */
  isStarted?: boolean;
  onClose?: () => void;
};

/** One line of plain text. */
export function Field({ desk, name, value, onSave, isStarted = false, onClose }: FieldProps) {
  const field = useRef<HTMLSpanElement>(null);
  // React only writes the first one; after that the text belongs to the person in it.
  const [first] = useState(value);
  /** What the server has, as it was written. It can answer with something else, like a name with its extension. */
  const saved = useRef(value);
  const { busy, problem, setProblem, save } = useLine(
    desk,
    () => {
      const text = (field.current?.textContent ?? "").replace(/\s+/g, " ").trim();
      return text === value || text === saved.current ? null : text;
    },
    async (next) => {
      const result = await onSave(next);
      if (result.ok) saved.current = next;
      return result;
    },
  );

  const show = () => {
    saved.current = value;
    if (field.current && field.current.textContent !== value) field.current.textContent = value;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when there is a new value
  useLayoutEffect(() => {
    if (document.activeElement !== field.current) show();
  }, [value]);

  useLayoutEffect(() => {
    const { current } = field;
    if (!isStarted || !current) return;
    current.focus({ preventScroll: true });
    // The menu of a row can be far from the name inside.
    current.scrollIntoView({ block: "center" });
    const text = current.firstChild;
    if (text) getSelection()?.setBaseAndExtent(text, 0, text, baseOf(current.textContent ?? "").length);
  }, [isStarted]);

  const leave = async () => {
    if (!(await save())) return;
    // Spaces that were not saved, or the extension that was left out.
    if (document.activeElement !== field.current && saved.current === value) show();
    if (isStarted) onClose?.();
  };
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: an input can't break into lines like the text around it */}
      <span
        ref={field}
        className="field-value"
        data-field=""
        data-placeholder={name}
        role="textbox"
        tabIndex={0}
        aria-label={name}
        aria-busy={busy}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck={name !== "name"}
        enterKeyHint="done"
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
          event.preventDefault();
          // What can't be saved must not keep anyone here.
          if (event.key === "Escape" && problem) {
            show();
            setProblem(null);
          }
          event.currentTarget.blur();
        }}
      >
        {first}
      </span>
      {problem && <Problem text={problem} />}
    </>
  );
}

const LineWriter = lazy(() => import("./line-writer.tsx"));

type ValueProps = {
  desk: Desk;
  name: string;
  value: Block;
  onSave: Save<Block>;
  /** Whether its entry is open. */
  isOpen: boolean;
  children: ReactNode;
};

/** The value of an attribute, which can have links. An editor as soon as its entry is open. */
export function Value({ isOpen, children, ...line }: ValueProps) {
  const [isLive, setLive] = useState(false);
  useEffect(() => {
    if (isOpen) setLive(true);
  }, [isOpen]);
  return (
    <div className="line" data-field="">
      {isLive ? (
        <Suspense fallback={children}>
          <LineWriter {...line}>{children}</LineWriter>
        </Suspense>
      ) : (
        children
      )}
    </div>
  );
}

/** Beside the name of an attribute. The history still has it afterwards. */
export function RemoveAttribute({ name, onRemove }: { name: string; onRemove: () => Promise<Result<unknown>> }) {
  const { busy, problem, run } = useAction();
  return (
    <>
      <button type="button" className="remove" disabled={busy} aria-label={`Delete ${name}`} title={`Delete ${name}`} onClick={() => run(onRemove)}>
        <Icon name="remove" />
      </button>
      {problem && <Problem text={problem} />}
    </>
  );
}

/** The last line of the attributes, for adding one. */
export function NewAttribute({ desk, onSave }: { desk: Desk; onSave: (name: string, value: Block) => Promise<Result<unknown>> }) {
  const [text, setText] = useState<string | null>(null);
  const [, name = "", value = ""] = /^([^:]+):(.+)$/s.exec(text ?? "")?.map((part) => part.trim()) ?? [];
  const isWhole = name !== "" && value !== "";
  const { problem, setProblem, save } = useLine(
    desk,
    () => (isWhole ? { name, value } : null),
    async (next) => {
      const result = await onSave(next.name, toBlock(next.value));
      if (result.ok) setText(null);
      return result;
    },
  );
  const stop = () => {
    setText(null);
    setProblem(null);
  };
  const add = () => {
    if (isWhole) save();
    else if (text?.trim()) setProblem("Write it as name: value");
    else stop();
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
          else stop();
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
