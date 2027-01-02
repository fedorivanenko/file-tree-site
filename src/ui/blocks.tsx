// How texts look and behave in an editor. They have the same elements as the
// rendered ones from content/render.ts, so that nothing seems to change.
import {
  type BlockObjectRenderProps,
  defineAnnotation,
  defineBlockObject,
  defineContainer,
  defineDecorator,
  defineInlineObject,
  defineTextBlock,
  type InlineObjectRenderProps,
  type Path,
  useEditor,
} from "@portabletext/editor";
import { defineBehavior, effect } from "@portabletext/editor/behaviors";
import { getActiveAnnotations } from "@portabletext/editor/selectors";
import { MarkdownShortcutsPlugin } from "@portabletext/plugin-markdown-shortcuts";
import { createContext, type ReactNode, useContext, useRef } from "react";
import type { Block } from "../content/document.ts";
import { AUDIO, linesOf, nameOf, PAGE, ratioOf, sizeOfPage, VIDEO, withLines, withRatio } from "../content/paths.ts";
import { TextButton } from "./text-button.tsx";

export type Tools = {
  /** The address of an image, which may be written relative to the note. */
  resolve: (src: string) => string;
  /** Chooses another image in place of this one. Only for texts. */
  swap?: (path: Path) => void;
};
export const Tools = createContext<Tools | null>(null);

function Media({ node, path, selected }: Pick<BlockObjectRenderProps, "node" | "path" | "selected">) {
  const { resolve, swap } = useContext(Tools) as Tools;
  const { src = "", alt = "" } = node as unknown as { src?: string; alt?: string };
  const url = resolve(src);
  const editor = useEditor();
  const onResize = (src: string) =>
    editor.send(path.length > 1 ? { type: "child.set", at: path, props: { src } } : { type: "block.set", at: path, props: { src } });
  return (
    <span className="media" contentEditable={false} data-selected={selected || undefined}>
      {PAGE.test(url) ? (
        <Page src={src} alt={alt} onResize={selected ? onResize : undefined} />
      ) : VIDEO.test(url) ? (
        <media-player key={url}>
          {/* biome-ignore lint/a11y/useMediaCaption: editor preview of a user file without a caption track */}
          <video src={url} aria-label={alt} controls playsInline preload="metadata" />
        </media-player>
      ) : AUDIO.test(url) ? (
        <media-player key={url}>
          {/* biome-ignore lint/a11y/useMediaCaption: editor preview of a user file without a caption track */}
          <audio src={url} aria-label={alt} controls preload="metadata" />
        </media-player>
      ) : (
        <img src={url} alt={alt} draggable={false} />
      )}
      {selected && swap && (
        // The focus stays in the text, or the image would no longer be selected.
        <TextButton
          label="replace"
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => swap(path)}
        />
      )}
    </span>
  );
}

const RATIOS = ["21:9", "16:9", "4:3", "1:1"];

/** An HTML file. Clicks select it, and don't reach what is in it. */
function Page({ src, alt, onResize }: { src: string; alt: string; onResize?: (src: string) => void }) {
  const { resolve } = useContext(Tools) as Tools;
  const frame = useRef<HTMLIFrameElement>(null);
  const [property, size] = sizeOfPage(src);
  const url = resolve(src);
  const name = decodeURIComponent(nameOf(url));
  /** With a ratio, it starts from how tall that is here. */
  const resize = (change: number) => {
    const page = frame.current;
    const lines = page && ratioOf(src) ? Math.round(page.clientHeight / Number.parseFloat(getComputedStyle(page).lineHeight)) : linesOf(src);
    onResize?.(withLines(src, linesOf(`#height=${lines + change}`)));
  };
  const button = (label: string, onClick: () => void, isOn?: boolean) => (
    <TextButton
      label={label}
      key={label}
      aria-pressed={isOn}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    />
  );
  return (
    <>
      <iframe
        ref={frame}
        src={url}
        title={alt || name}
        sandbox="allow-scripts"
        loading="lazy"
        tabIndex={-1}
        style={{ [property]: size } as React.CSSProperties}
      />
      <span className="live">
        {name}
        {onResize && (
          <>
            {" "}
            {button("shorter", () => resize(-4))} {button("taller", () => resize(4))}
            {RATIOS.map((ratio) => [" ", button(ratio, () => onResize(withRatio(src, ratio)), ratioOf(src) === ratio)])}
          </>
        )}
      </span>
    </>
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
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the address is also in the field below the link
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
      <Tag {...props.attributes}>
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

export const lineNodes = [defineTextBlock({ type: "block", render: ({ attributes, children }) => <div {...attributes}>{children}</div> }), ...marks];

export const nodes = [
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
export const linkBehaviors = [
  defineBehavior({
    on: "keyboard.keydown",
    guard: ({ event, snapshot }) =>
      (event.originEvent.metaKey || event.originEvent.ctrlKey) && event.originEvent.key === "k" && getActiveAnnotations(snapshot).length === 0,
    actions: [() => [effect(({ send }) => send({ type: "annotation.add", annotation: { name: "link", value: { href: "" } } }))]],
  }),
];

type Known = {
  schema: {
    decorators: readonly { name: string }[];
    styles: readonly { name: string }[];
    lists: readonly { name: string }[];
    annotations: readonly { name: string }[];
    blockObjects: readonly { name: string }[];
  };
};
const known =
  (kind: keyof Known["schema"], name: string) =>
  ({ context }: { context: Known }) =>
    context.schema[kind].find((each) => each.name === name)?.name;
export const Shortcuts = () => (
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

/** The place after the last letter of a block. */
export function endOf(block: Block) {
  const child = block.children?.at(-1);
  const point = child
    ? { path: [{ _key: block._key }, "children", { _key: child._key }], offset: child._type === "span" ? (child as { text: string }).text.length : 0 }
    : { path: [{ _key: block._key }], offset: 0 };
  return { anchor: point, focus: point };
}
