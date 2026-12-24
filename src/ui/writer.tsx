// The text of an entry while someone writes in it. It has the same elements as
// the rendered one from content/render.ts, so that nothing seems to change.
import {
  type BlockObjectRenderProps,
  defineAnnotation,
  defineBlockObject,
  defineContainer,
  defineDecorator,
  defineInlineObject,
  defineTextBlock,
  EditorProvider,
  type Editor,
  type InlineObjectRenderProps,
  type Path,
  PortableTextEditable,
  useEditor,
  useEditorSelector,
} from "@portabletext/editor";
import { defineBehavior, effect } from "@portabletext/editor/behaviors";
import { BehaviorPlugin, EditorRefPlugin, EventListenerPlugin, NodePlugin } from "@portabletext/editor/plugins";
import { getActiveAnnotations, getFocusTextBlock } from "@portabletext/editor/selectors";
import { MarkdownShortcutsPlugin } from "@portabletext/plugin-markdown-shortcuts";
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Block, type Document, isBlank, type Mark, type Span } from "../content/document.ts";
import { encodePath, isPlain as isPlainPath, parentOf, VIDEO } from "../content/paths.ts";
import { definition, lineDefinition } from "../content/schema.ts";
import type { Node } from "../content/tree.ts";
import { type Viewer, placeCursor } from "./desk.ts";
import { useDraft } from "./draft.ts";
import { Gallery } from "./gallery.tsx";
import { Problem } from "./problem.tsx";
import { describe, useUploads } from "./uploads.ts";

/** Where someone clicked, and the image that was there. */
export type Start = { x: number; y: number; src?: string } | null;

type Tools = {
  /** The address of an image, which may be written relative to the note. */
  resolve: (src: string) => string;
  /** Chooses another image in place of this one. Only for texts. */
  swap?: (path: Path) => void;
};
const Tools = createContext<Tools | null>(null);

function Media({ node, path, selected }: Pick<BlockObjectRenderProps, "node" | "path" | "selected">) {
  const { resolve, swap } = useContext(Tools) as Tools;
  const { src = "", alt = "" } = node as unknown as { src?: string; alt?: string };
  const url = resolve(src);
  return (
    <span className="media" contentEditable={false} data-selected={selected || undefined}>
      {VIDEO.test(url) ? <video src={url} aria-label={alt} controls playsInline preload="metadata" /> : <img src={url} alt={alt} draggable={false} />}
      {selected && swap && (
        // The focus stays in the text, or the image would no longer be selected.
        <button type="button" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.preventDefault()} onClick={() => swap(path)}>
          [replace]
        </button>
      )}
    </span>
  );
}

/** Code is a field of its own inside the text. */
function Code({ node, path }: Pick<BlockObjectRenderProps, "node" | "path">) {
  const editor = useEditor();
  const code = String((node as { code?: string }).code ?? "");
  return (
    <code contentEditable={false}>
      <textarea
        value={code}
        rows={code.split("\n").length}
        spellCheck={false}
        aria-label="Code"
        onChange={(event) => editor.send({ type: "block.set", at: path, props: { code: event.target.value } })}
        onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}
        onPaste={(event) => event.stopPropagation()}
      />
    </code>
  );
}

/** Opens with Cmd or Ctrl. A plain click is for writing. */
function Link({ href, children }: { href: string; children: ReactNode }) {
  const { resolve } = useContext(Tools) as Tools;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the address is also in the field below the link
    <span
      className="link"
      title="Cmd or Ctrl+click opens it"
      onClick={(event) => {
        if (!event.metaKey && !event.ctrlKey) return;
        const to = /^(https?|mailto):/i.test(href) ? href : resolve(href);
        const base = window.location.origin;
        if (URL.canParse(to, base) && /^(https?|mailto):$/.test(new URL(to, base).protocol)) window.open(new URL(to, base), "_blank", "noopener");
      }}
    >
      {children}
    </span>
  );
}

const inlineImage = (props: InlineObjectRenderProps) => (
  <span {...props.attributes}>
    <Media {...props} />
    {props.children}
  </span>
);
const object = (type: string, Tag: "p" | "pre" | "div", render: (props: BlockObjectRenderProps) => ReactNode) =>
  defineBlockObject({
    type,
    render: (props) => (
      <Tag {...props.attributes} >
        {render(props)}
        {props.children}
      </Tag>
    ),
  });

const marks = [
  defineDecorator({ type: "strong", render: ({ children }) => <strong>{children}</strong> }),
  defineDecorator({ type: "em", render: ({ children }) => <em>{children}</em> }),
  defineDecorator({ type: "code", render: ({ children }) => <code>{children}</code> }),
  defineDecorator({ type: "strike-through", render: ({ children }) => <del>{children}</del> }),
  // Without an address it is only for show. With one, browsers would drag it instead of selecting its text.
  defineAnnotation({ type: "link", render: ({ annotation, children }) => <Link href={String(annotation.href ?? "")}>{children}</Link> }),
  defineInlineObject({ type: "image", render: inlineImage }),
];

const lineNodes = [defineTextBlock({ type: "block", render: ({ attributes, children }) => <div {...attributes}>{children}</div> }), ...marks];

const nodes = [
  defineTextBlock({
    type: "block",
    render: ({ attributes, children, node }) => {
      const { style = "normal", listItem, level = 1, checked } = node as unknown as Block & { checked?: boolean };
      if (listItem) {
        return (
          <div {...attributes} className="item" data-list={listItem} data-checked={checked || undefined} style={{ "--level": level } as React.CSSProperties}>
            {children}
          </div>
        );
      }
      const Tag = (style === "normal" ? "p" : style) as "p";
      return <Tag {...attributes}>{children}</Tag>;
    },
  }),
  ...marks,
  object("image", "p", (props) => <Media {...props} />),
  object("code", "pre", (props) => <Code {...props} />),
  object("horizontal-rule", "div", () => <hr contentEditable={false} />),
  defineContainer({
    type: "table",
    arrayField: "rows",
    render: ({ attributes, children }) => (
      <table {...attributes}>
        <tbody>{children}</tbody>
      </table>
    ),
  }),
  defineContainer({ type: "row", arrayField: "cells", render: ({ attributes, children }) => <tr {...attributes}>{children}</tr> }),
  defineContainer({ type: "cell", arrayField: "value", render: ({ attributes, children }) => <td {...attributes}>{children}</td> }),
];

/** Cmd+K or Ctrl+K makes a link. */
const linkBehaviors = [
  defineBehavior({
    on: "keyboard.keydown",
    guard: ({ event, snapshot }) =>
      (event.originEvent.metaKey || event.originEvent.ctrlKey) && event.originEvent.key === "k" && getActiveAnnotations(snapshot).length === 0,
    actions: [() => [effect(({ send }) => send({ type: "annotation.add", annotation: { name: "link", value: { href: "" } } }))]],
  }),
];

type Known = { schema: { decorators: readonly { name: string }[]; styles: readonly { name: string }[]; lists: readonly { name: string }[]; annotations: readonly { name: string }[]; blockObjects: readonly { name: string }[] } };
const known = (kind: keyof Known["schema"], name: string) => ({ context }: { context: Known }) => context.schema[kind].find((each) => each.name === name)?.name;
const Shortcuts = () => (
  <MarkdownShortcutsPlugin
    boldDecorator={known("decorators", "strong")}
    italicDecorator={known("decorators", "em")}
    codeDecorator={known("decorators", "code")}
    strikeThroughDecorator={known("decorators", "strike-through")}
    defaultStyle={known("styles", "normal")}
    blockquoteStyle={known("styles", "blockquote")}
    headingStyle={({ context, props }) => known("styles", `h${props.level}`)({ context })}
    orderedList={known("lists", "number")}
    unorderedList={known("lists", "bullet")}
    horizontalRuleObject={({ context }) => (known("blockObjects", "horizontal-rule")({ context }) ? { _type: "horizontal-rule" } : undefined)}
    linkObject={({ context, props }) => (known("annotations", "link")({ context }) ? { _type: "link", href: props.href } : undefined)}
  />
);

/** The address of the link that the cursor is in, which nothing else on the page shows. */
function LinkField() {
  const editor = useEditor();
  const link = useEditorSelector(editor, getActiveAnnotations).find(({ _type }) => _type === "link") as { _key: string; href?: string } | undefined;
  const block = useEditorSelector(editor, getFocusTextBlock);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const key = link?._key;

  useLayoutEffect(() => {
    if (!key) return setPlace(null);
    let frame = 0;
    // The cursor of a text that has just been opened is not on the page yet.
    const measure = (tries: number) => {
      const rect = editor.dom.getSelectionRect(editor.getSnapshot());
      const around = editor.dom.getEditorElement()?.parentElement?.getBoundingClientRect();
      if (rect && around) setPlace({ top: rect.bottom - around.top, left: Math.max(0, Math.min(rect.left - around.left, around.width - 320)) });
      else if (tries > 0) frame = requestAnimationFrame(() => measure(tries - 1));
    };
    measure(30);
    return () => cancelAnimationFrame(frame);
  }, [key, editor]);
  useEffect(() => {
    // A new link has no address yet.
    if (place && link && !link.href) field.current?.focus();
  }, [place, link]);

  if (!link || !block || !place) return null;
  const save = (href: string) => {
    if (href.trim()) editor.send({ type: "annotation.set", at: [...block.path, "markDefs", { _key: link._key }], props: { href: href.trim() } });
    else editor.send({ type: "annotation.remove", annotation: { name: "link" } });
  };
  return (
    <input
      key={link._key}
      ref={field}
      className="link-field"
      style={place}
      defaultValue={link.href}
      placeholder="address"
      aria-label="Address of the link"
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      onBlur={(event) => save(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        if (event.key === "Enter") save(event.currentTarget.value);
        editor.send({ type: "focus" });
      }}
    />
  );
}

type Props = {
  node: Node;
  viewer: Viewer;
  start: Start;
  className: string;
  /** The rendered text, until this one is ready. */
  children: ReactNode;
  /** For the page, to save before something else happens. */
  finish: RefObject<(() => boolean | Promise<boolean>) | null>;
  onClose: () => void;
};

export default function Writer({ node, viewer, start, className, children, finish, onClose }: Props) {
  const draft = useDraft(node.id);
  const { conflict } = draft;
  const isPlain = isPlainPath(node.path);
  const [first, setFirst] = useState<string | null>(null);
  if (first === null && draft.text !== null) setFirst(draft.text);
  /** Hands over what was written since the last time. */
  const collect = useRef<(() => void) | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const seen = useRef(node.edits);
  const leaving = useRef<(() => void)[]>([]);
  useLayoutEffect(() => {
    seen.current = node.edits;
    if (node.edits >= draft.last().edits) for (const leave of leaving.current.splice(0)) leave();
  });
  /** Saves, and waits until the page has the text. False if it could not be saved. */
  const settle = async () => {
    collect.current?.();
    if (draft.isDone()) return true;
    if (!(await draft.finish())) return false;
    if (seen.current < draft.last().edits) {
      await new Promise<void>((resolve) => {
        leaving.current.push(resolve);
        setTimeout(resolve, 1000);
      });
    }
    return true;
  };
  const close = async () => {
    if (await settle()) onClose();
  };
  const now = useRef({ close });
  useLayoutEffect(() => {
    now.current = { close };
    finish.current = settle;
  });
  useEffect(() => () => void (finish.current = null), [finish]);

  useEffect(() => {
    let isElsewhere = false;
    const onPointerDown = (event: PointerEvent) => {
      isElsewhere = event.button === 0 && !(event.target as Element).closest("[data-writing], .toolbar, .status");
    };
    const onClick = () => {
      // Not while selecting something to copy.
      if (isElsewhere && getSelection()?.isCollapsed !== false) now.current.close();
      isElsewhere = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "s") event.preventDefault();
      else if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) now.current.close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (conflict) {
    return (
      <div className={`${className} conflict`} data-writing="">
        <Problem text={`${conflict.draftBy} changed this text while you were writing. Their text:`} />
        <div className="past" dangerouslySetInnerHTML={{ __html: conflict.html }} />
        <div className="tools">
          <button type="button" onClick={() => draft.resolve("mine")}>
            [keep mine]
          </button>
          <button
            type="button"
            onClick={async () => {
              collect.current = null;
              draft.resolve("theirs");
              if (await draft.finish()) onClose();
            }}
          >
            [use theirs]
          </button>
          <span>The history keeps the other one.</span>
        </div>
      </div>
    );
  }
  return (
    <div ref={box} data-writing="" className="writer">
      {first === null ? (
        children
      ) : isPlain ? (
        <Plain text={first} start={start} className={className} onWrite={draft.write} />
      ) : (
        <Rich source={draft.text ?? first} {...{ node, viewer, start, className, collect }} onWrite={draft.write} save={draft.save}>
          {children}
        </Rich>
      )}
      {draft.problem && <Notice>{<Problem text={draft.problem} />}</Notice>}
    </div>
  );
}

const Notice = ({ children }: { children: ReactNode }) => <div className="notice">{children}</div>;

/** The text of a .txt file. */
function Plain({ text, start, className, onWrite }: { text: string; start: Start; className: string; onWrite: (text: string) => void }) {
  const field = useRef<HTMLPreElement>(null);
  const [first] = useState(text);
  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.focus({ preventScroll: true });
    placeCursor(field.current, start);
  }, [start]);
  return (
    <div className={className}>
      {/* biome-ignore lint/a11y/useSemanticElements: it looks like the text it replaces */}
      <pre
        ref={field}
        className="text"
        role="textbox"
        aria-multiline="true"
        tabIndex={0}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        onInput={(event) => onWrite(event.currentTarget.textContent ?? "")}
      >
        {first}
      </pre>
    </div>
  );
}

type RichProps = {
  source: string;
  node: Node;
  viewer: Viewer;
  start: Start;
  className: string;
  collect: RefObject<(() => void) | null>;
  onWrite: (source: string) => void;
  save: () => Promise<unknown>;
  /** Shown until the editor is ready, so that the page doesn't jump. */
  children: ReactNode;
};

function Rich({ source, node, viewer, start, className, collect, onWrite, save, children }: RichProps) {
  const [isReady, setReady] = useState(false);
  const [{ attributes, title, content }] = useState(() => {
    const { attributes, content } = JSON.parse(source) as Document;
    // A folder shows its title in its row. Only the front page has it in the text.
    const isTitled = node.kind === "folder" && node.path !== "" && content[0]?.style === "h1";
    return { attributes, title: isTitled ? content.slice(0, 1) : [], content: isTitled ? content.slice(1) : content };
  });
  const editor = useRef<Editor>(null);
  const [gallery, setGallery] = useState<{ path?: Path; isTyped?: boolean } | null>(null);
  /** Lets a slash through that would open the gallery. */
  const isSlash = useRef(false);
  const folder = node.kind === "folder" ? node.path : parentOf(node.path);
  const tools = useMemo<Tools>(
    () => ({
      resolve: (src) => (/^https:/i.test(src) || !URL.canParse(src, "http://site") ? src : new URL(src, `http://site/${encodePath(folder)}`).pathname),
      swap: (path) => setGallery({ path }),
    }),
    [folder],
  );

  // Escape closes the gallery first, wherever the focus is, and the text only after that.
  const isChoosing = gallery !== null;
  const isTyped = gallery?.isTyped;
  useEffect(() => {
    if (!isChoosing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setGallery(null);
      editor.current?.send({ type: "focus" });
      if (!isTyped) return;
      // Someone may have wanted the slash and not the gallery.
      isSlash.current = true;
      editor.current?.send({ type: "insert.text", text: "/" });
      isSlash.current = false;
    };
    const onClick = (event: Event) => {
      if ((event.target as Element).closest(".sheet")) return;
      event.preventDefault();
      event.stopPropagation();
      setGallery(null);
    };
    addEventListener("keydown", onKeyDown, true);
    addEventListener("click", onClick, true);
    return () => {
      removeEventListener("keydown", onKeyDown, true);
      removeEventListener("click", onClick, true);
    };
  }, [isChoosing, isTyped]);

  const hasChanged = useRef(false);
  const write = () => {
    if (!hasChanged.current || !editor.current) return;
    hasChanged.current = false;
    const value = (editor.current.getSnapshot().context.value ?? []) as unknown as Block[];
    // Empty lines are only there to be written in.
    const written = value.filter((block) => !isBlank(block));
    onWrite(JSON.stringify({ attributes, content: [...title, ...written] }));
  };
  const writeNow = useRef(write);
  writeNow.current = write;
  useLayoutEffect(() => {
    const read = () => writeNow.current();
    collect.current = read;
    return () => {
      if (collect.current === read) collect.current = null;
    };
  }, [collect]);

  const insert = (urls: string[]) => {
    const { current } = editor;
    if (!current) return;
    const path = gallery?.path;
    setGallery(null);
    if (path) {
      current.send(path.length > 1 ? { type: "child.set", at: path, props: { src: urls[0], alt: describe(urls[0]) } } : { type: "block.set", at: path, props: { src: urls[0], alt: describe(urls[0]) } });
    } else {
      for (const url of urls) current.send({ type: "insert.block", block: { _type: "image", src: url, alt: describe(url) }, placement: "auto", select: "end" });
    }
    current.send({ type: "focus" });
  };
  const uploads = useUploads(viewer.largest, insert);
  /** Takes files out of a paste or drop. Copied text may come with a picture of itself. */
  const take = (event: React.ClipboardEvent | React.DragEvent, data: DataTransfer) => {
    if (!data.files.length || data.types.includes("text/plain")) return;
    event.preventDefault();
    event.stopPropagation();
    uploads.upload([...data.files]);
  };

  const behaviors = useMemo(
    () => [
      // A slash in an empty line opens the gallery.
      defineBehavior({
        on: "insert.text",
        guard: ({ event, snapshot }) => {
          const block = getFocusTextBlock(snapshot);
          return event.text === "/" && !isSlash.current && block?.path.length === 1 && block.node.children.every((child) => child._type === "span" && child.text === "");
        },
        actions: [() => [effect(() => setGallery({ isTyped: true }))]],
      }),
      ...linkBehaviors,
    ],
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the editor takes the place of the text
  useLayoutEffect(() => {
    const { current } = editor;
    if (!isReady || !current) return;
    current.dom.getEditorElement()?.setAttribute("tabindex", "0");
    const value = current.getSnapshot().context.value ?? [];
    const point = start && current.dom.getPointAtCoordinates(start);
    if (point) current.send({ type: "select", at: { anchor: point, focus: point } });
    else {
      const last = value.at(-1);
      if (last) current.send({ type: "select", at: endOf(last as unknown as Block) });
    }
    current.send({ type: "focus" });
    const { src } = start ?? {};
    if (!src) return;
    const pick = (path: Path) => {
      const at = { path, offset: 0 };
      current.send({ type: "select", at: { anchor: at, focus: at } });
    };
    for (const block of value as unknown as Block[]) {
      const path = [{ _key: block._key }];
      const isSame = (each: Block) => each._type === "image" && tools.resolve(String(each.src)) === src;
      if (isSame(block)) return pick(path);
      const child = block.children?.find((each) => isSame(each as Block));
      if (child) return pick([...path, "children", { _key: child._key }]);
    }
  }, [isReady]);

  return (
    // Files can be pasted and dropped anywhere in the text.
    // biome-ignore lint/a11y/noStaticElementInteractions: see above
    <div
      className={isReady ? undefined : "preparing"}
      onPasteCapture={(event) => take(event, event.clipboardData)}
      onDragOverCapture={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
      onDropCapture={(event) => {
        const point = event.dataTransfer.files.length ? editor.current?.dom.getPointAtCoordinates({ x: event.clientX, y: event.clientY }) : null;
        if (point) editor.current?.send({ type: "select", at: { anchor: point, focus: point } });
        take(event, event.dataTransfer);
      }}
    >
      {!isReady && children}
      <Tools value={tools}>
        <EditorProvider initialConfig={{ schemaDefinition: definition, initialValue: content as never }}>
          <EditorRefPlugin ref={editor} />
          <NodePlugin nodes={nodes} />
          <BehaviorPlugin behaviors={behaviors} />
          <Shortcuts />
          <EventListenerPlugin
            on={(event) => {
              if (event.type === "ready") setReady(true);
              if (event.type !== "operation" || event.origin !== "local") return;
              if (!hasChanged.current) queueMicrotask(() => writeNow.current());
              hasChanged.current = true;
            }}
          />
          <PortableTextEditable className={className} aria-label={`Text of ${node.name || "the front page"}`} spellCheck />
          <LinkField />
        </EditorProvider>
      </Tools>
      {gallery && (
        // biome-ignore lint/a11y/useSemanticElements: `dialog` would need a script to open
        <div
          className="sheet"
          role="dialog"
          aria-label="Images and videos"
        >
          <Gallery save={save} onPick={(url) => insert([url])} onFiles={uploads.upload} />
        </div>
      )}
      {(uploads.progress || uploads.problem) && <Notice>{uploads.progress ?? <Problem text={uploads.problem ?? ""} />}</Notice>}
    </div>
  );
}

function endOf(block: Block) {
  const child = block.children?.at(-1);
  const point = child
    ? { path: [{ _key: block._key }, "children", { _key: child._key }], offset: child._type === "span" ? (child as { text: string }).text.length : 0 }
    : { path: [{ _key: block._key }], offset: 0 };
  return { anchor: point, focus: point };
}

type LineProps = {
  name: string;
  value: Block;
  start: Start;
  /** Whether the last try to save it did not work. */
  hasFailed: boolean;
  /** False if it could not be saved. */
  onSave: (value: Block) => Promise<boolean>;
  onClose: () => void;
  /** The rendered value, until the editor is ready. */
  children: ReactNode;
};

/** The value of an attribute while someone writes in it. */
export function LineWriter({ name, value, start, hasFailed, onSave, onClose, children }: LineProps) {
  const [isReady, setReady] = useState(false);
  const editor = useRef<Editor>(null);
  const isOver = useRef(false);
  const hasChanged = useRef(false);
  const tools = useMemo<Tools>(() => ({ resolve: (src) => src }), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the editor takes the place of the value
  useLayoutEffect(() => {
    const { current } = editor;
    if (!isReady || !current) return;
    const point = start && current.dom.getPointAtCoordinates(start);
    current.send({ type: "select", at: point ? { anchor: point, focus: point } : endOf(value) });
    current.send({ type: "focus" });
  }, [isReady]);

  const stop = async () => {
    if (isOver.current || !isReady) return;
    isOver.current = true;
    if (!hasChanged.current) return onClose();
    // Pasted text can have several lines.
    const blocks = (editor.current?.getSnapshot().context.value ?? []) as unknown as Block[];
    const children = blocks.flatMap((block, at): (Span | Block)[] => [
      ...(at ? [{ _type: "span", _key: `${block._key}-`, text: " ", marks: [] } as Span] : []),
      ...(block.children ?? []),
    ]);
    const markDefs = blocks.flatMap((block): Mark[] => block.markDefs ?? []);
    if (!(await onSave({ ...value, children, markDefs }))) isOver.current = false;
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the editor inside
    <div
      className="line"
      data-writing=""
      data-field=""
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && stop()}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing || (event.target as Element).closest(".link-field")) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        // What can't be saved must not keep anyone here.
        if (event.key === "Escape" && hasFailed) onClose();
        else stop();
      }}
    >
      {!isReady && children}
      <Tools value={tools}>
        <EditorProvider initialConfig={{ schemaDefinition: lineDefinition, initialValue: [value] as never }}>
          <EditorRefPlugin ref={editor} />
          <NodePlugin nodes={lineNodes} />
          <BehaviorPlugin behaviors={linkBehaviors} />
          <Shortcuts />
          <EventListenerPlugin
            on={(event) => {
              if (event.type === "ready") setReady(true);
              if (event.type === "operation" && event.origin === "local") hasChanged.current = true;
            }}
          />
          <PortableTextEditable className={isReady ? undefined : "behind"} aria-label={name} spellCheck />
          <LinkField />
        </EditorProvider>
      </Tools>
    </div>
  );
}
