// The value of an attribute for people who can write in it.
import { EditorProvider, type Editor, PortableTextEditable } from "@portabletext/editor";
import { BehaviorPlugin, EditorRefPlugin, EventListenerPlugin, NodePlugin } from "@portabletext/editor/plugins";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { Block, Mark, Span } from "../content/document.ts";
import { lineDefinition } from "../content/schema.ts";
import type { Result } from "../server/api.ts";
import { lineNodes, linkBehaviors, Shortcuts, Tools } from "./blocks.tsx";
import type { Desk } from "./editor-session.ts";
import { useLine } from "./field.tsx";
import { TextPanel } from "./text-panel.tsx";
import { Problem } from "./problem.tsx";

type Props = {
  desk: Desk;
  name: string;
  value: Block;
  onSave: (value: Block) => Promise<Result<unknown>>;
  /** The rendered value, until the editor is ready. */
  children: ReactNode;
};

const tools: Tools = { resolve: (src) => src };
const isSame = (a: Block, b: Block) => JSON.stringify([a.children, a.markDefs]) === JSON.stringify([b.children, b.markDefs]);

export default function LineWriter({ desk, name, value, onSave, children }: Props) {
  /** What the editor starts with. It starts again when `round` changes. */
  const [start, setStart] = useState({ value, round: 0 });
  const [ready, setReady] = useState(-1);
  const editor = useRef<Editor>(null);
  const hasChanged = useRef(false);
  /** What the server has, as it was written here. */
  const saved = useRef(value);

  const { problem, setProblem, save } = useLine(
    desk,
    () => {
      if (!hasChanged.current) return null;
      // Pasted text can have several lines.
      const blocks = (editor.current?.getSnapshot().context.value ?? []) as unknown as Block[];
      const children = blocks.flatMap((block, at): (Span | Block)[] => [
        ...(at ? [{ _type: "span", _key: `${block._key}-`, text: " ", marks: [] } as Span] : []),
        ...(block.children ?? []),
      ]);
      return { ...value, children, markDefs: blocks.flatMap((block): Mark[] => block.markDefs ?? []) };
    },
    async (next) => {
      hasChanged.current = false;
      const result = await onSave(next);
      if (result.ok) saved.current = next;
      else hasChanged.current = true;
      return result;
    },
  );

  const restart = () => {
    hasChanged.current = false;
    saved.current = value;
    setStart(({ round }) => ({ value, round: round + 1 }));
  };
  // It was changed somewhere else: in the history, or by someone else.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when there is a new value
  useLayoutEffect(() => {
    if (!hasChanged.current && !isSame(value, saved.current)) restart();
  }, [value]);

  const isReady = ready === start.round;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the editor inside
    <div
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && save()}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing || (event.target as Element).closest(".popup")) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        // What can't be saved must not keep anyone here.
        if (event.key === "Escape" && problem) {
          setProblem(null);
          restart();
        }
        (event.target as HTMLElement).blur();
      }}
    >
      {!isReady && children}
      <Tools value={tools}>
        <EditorProvider key={start.round} initialConfig={{ schemaDefinition: lineDefinition, initialValue: [start.value] as never }}>
          <EditorRefPlugin ref={editor} />
          <NodePlugin nodes={lineNodes} />
          <BehaviorPlugin behaviors={linkBehaviors} />
          <Shortcuts />
          <EventListenerPlugin
            on={(event) => {
              if (event.type === "ready") setReady(start.round);
              if (event.type === "operation" && event.origin === "local") hasChanged.current = true;
            }}
          />
          <PortableTextEditable className={isReady ? undefined : "behind"} tabIndex={0} aria-label={name} spellCheck />
          {isReady && <TextPanel />}
        </EditorProvider>
      </Tools>
      {problem && <Problem text={problem} />}
    </div>
  );
}
