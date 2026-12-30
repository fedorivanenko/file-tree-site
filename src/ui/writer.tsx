import { UploadStatus } from "./upload-status.tsx";
// The text of an entry for people who can write in it.
import { EditorProvider, type Editor, type Path, PortableTextEditable } from "@portabletext/editor";
import { defineBehavior, effect } from "@portabletext/editor/behaviors";
import { BehaviorPlugin, EditorRefPlugin, EventListenerPlugin, NodePlugin } from "@portabletext/editor/plugins";
import { getFocusTextBlock } from "@portabletext/editor/selectors";
import { ReportSave } from "./status.tsx";
import { flushSync } from "react-dom";
import { type ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Block, type Document, isBlank, textOf, splitTitle } from "../content/document.ts";
import { IMAGE, MEDIA } from "../content/paths.ts";
import { definition } from "../content/schema.ts";
import type { EditorNode, Node } from "../content/tree.ts";
import { endOf, linkBehaviors, nodes, Shortcuts, Tools } from "./blocks.tsx";
import { AddMedia } from "./add-media.tsx";
import { Dialog } from "./dialog.tsx";
import type { Desk } from "./editor-session.ts";
import { useDraft } from "./draft.ts";
import { useSaver } from "./field.tsx";
import { Gallery } from "./gallery.tsx";
import { TextPanel } from "./text-panel.tsx";
import { Problem } from "./problem.tsx";
import { describe, useUploads } from "./uploads.ts";

type Props = {
  node: EditorNode;
  text: Document;
  desk: Desk;
  className: string;
  /** The rendered text, until this one is ready. */
  children: ReactNode;
};

export default function Writer({ node, text, desk, className, children }: Props) {
  const draft = useDraft(node, text, desk.commands.saveBody, desk.viewer.id);
  const { conflict, start } = draft;
  useSaver(desk, draft.save);
  const report = useContext(ReportSave);
  useLayoutEffect(() => {
    report(draft.status);
    return () => report(null);
  }, [report, draft.status]);

  if (draft.recovery)
    return (
      <section data-writing="" aria-label="Recover draft">
        <p>Unsaved text from this tab. Restoring saves it as a draft over the current text.</p>
        <blockquote>{draft.recovery.map(textOf).join(" ")}</blockquote>
        <button type="button" onClick={() => draft.recover(true)}>
          [restore draft]
        </button>{" "}
        <button type="button" onClick={() => draft.recover(false)}>
          [discard local copy]
        </button>
      </section>
    );
  if (conflict) {
    return (
      <div className={`${className} conflict`} data-writing="">
        <Problem text={`${conflict.draftBy} changed this text while you were writing. Their text:`} />
        <div className="past" dangerouslySetInnerHTML={{ __html: conflict.html }} />
        <div className="tools">
          <button type="button" onClick={() => draft.resolve("mine")}>
            [keep mine]
          </button>
          <button type="button" onClick={() => draft.resolve("theirs")}>
            [use theirs]
          </button>
          {desk.features.history && <span>The history keeps the other one.</span>}
        </div>
      </div>
    );
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are for the editor inside
    <div
      data-writing=""
      data-search-editor=""
      className="writer"
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && draft.save()}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault();
          void draft.save();
        } else if (event.key === "Escape" && !event.nativeEvent.isComposing) (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <Rich key={start.round} body={start.body} {...{ node, desk, className }} onWrite={draft.write} save={draft.save}>
        {children}
      </Rich>
      {draft.storageError && draft.status && draft.status !== "saved" && <span role="alert">Local recovery unavailable. Keep this tab open until saved.</span>}
      {draft.problem && <Notice>{<Problem text={draft.problem} />}</Notice>}
    </div>
  );
}

const Notice = ({ children }: { children: ReactNode }) => <div className="notice">{children}</div>;

type RichProps = {
  /** Only what it starts with counts. */
  body: Block[];
  node: Node;
  desk: Desk;
  className: string;
  onWrite: (body: Block[]) => void;
  save: () => Promise<unknown>;
  /** Shown until the editor is ready, so that the page doesn't jump. */
  children: ReactNode;
};

function Rich({ body, node, desk, className, onWrite, save, children }: RichProps) {
  const [isReady, setReady] = useState(false);
  // Only the front page has its title in the text. Folders show it in their row.
  const [{ title, rest }] = useState(() => (node.kind !== "folder" || node.url === "/" ? { title: [], rest: body } : splitTitle(body)));
  const editor = useRef<Editor>(null);
  const [gallery, setGallery] = useState<{ path?: Path; isTyped?: boolean; isBelow?: boolean } | null>(null);
  /** The text lets go of the focus first. A dialog would give it back without the place of the cursor, which only the editor knows. */
  const openGallery = useCallback((next: { path?: Path; isTyped?: boolean; isBelow?: boolean }) => {
    (editor.current?.dom.getEditorElement() as HTMLElement | null | undefined)?.blur();
    setGallery(next);
  }, []);
  /** Lets a slash through that would open the gallery. */
  const isSlash = useRef(false);
  const folder = node.kind === "folder" ? node.url : node.parent;
  const tools = useMemo<Tools>(
    () => ({
      resolve: (src) => (/^https:/i.test(src) || !URL.canParse(src, "http://site") ? src : new URL(src, `http://site${folder}`).pathname),
      swap: (path) => openGallery({ path }),
    }),
    [folder, openGallery],
  );

  /** At once, or the page behind the gallery could not have the focus yet. */
  const closeGallery = (isEscape = false) => {
    const isTyped = gallery?.isTyped;
    flushSync(() => setGallery(null));
    editor.current?.send({ type: "focus" });
    if (!isEscape || !isTyped) return;
    // Someone may have wanted the slash and not the gallery.
    isSlash.current = true;
    editor.current?.send({ type: "insert.text", text: "/" });
    isSlash.current = false;
  };

  const hasChanged = useRef(false);
  const write = () => {
    if (!hasChanged.current || !editor.current) return;
    hasChanged.current = false;
    const value = (editor.current.getSnapshot().context.value ?? []) as unknown as Block[];
    // Empty lines are only there to be written in.
    const written = value.filter((block) => !isBlank(block));
    onWrite([...title, ...written]);
  };
  const writeNow = useRef(write);
  writeNow.current = write;
  const altFor = (url: string) =>
    IMAGE.test(url)
      ? (window.prompt("Describe the image for people who cannot see it. Leave blank for a decorative image.", describe(url)) ?? describe(url))
      : describe(url);
  const insert = (urls: string[]) => {
    const { current } = editor;
    if (!current) return;
    const path = gallery?.path;
    // From the button beside a line, it goes below what is written there and doesn't split it.
    const block = getFocusTextBlock(current.getSnapshot());
    const isBelow = gallery?.isBelow && block?.node.children.some((child) => child._type !== "span" || child.text !== "");
    if (gallery) flushSync(() => setGallery(null));
    if (path) {
      current.send(
        path.length > 1
          ? { type: "child.set", at: path, props: { src: urls[0], alt: altFor(urls[0]) } }
          : { type: "block.set", at: path, props: { src: urls[0], alt: altFor(urls[0]) } },
      );
    } else {
      for (const url of urls)
        current.send({ type: "insert.block", block: { _type: "image", src: url, alt: altFor(url) }, placement: isBelow ? "after" : "auto", select: "end" });
    }
    current.send({ type: "focus" });
  };
  const uploads = useUploads(MEDIA, desk.viewer.largest, (urls) => insert(urls.map(decodeURI)));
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
          return (
            event.text === "/" &&
            !isSlash.current &&
            block?.path.length === 1 &&
            block.node.children.every((child) => child._type === "span" && child.text === "")
          );
        },
        actions: [() => [effect(() => openGallery({ isTyped: true }))]],
      }),
      ...linkBehaviors,
    ],
    [openGallery],
  );

  const uploadStatus = (uploads.progress || uploads.failed.length > 0 || uploads.notice) && <UploadStatus jobs={uploads} />;

  const isFresh = desk.panels.isOpen("text", node);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the editor takes the place of the text
  useLayoutEffect(() => {
    const { current } = editor;
    if (!isReady || !current) return;
    current.dom.getEditorElement()?.setAttribute("tabindex", "0");
    if (!isFresh) return;
    const last = (current.getSnapshot().context.value ?? []).at(-1);
    if (last) current.send({ type: "select", at: endOf(last as unknown as Block) });
    current.send({ type: "focus" });
    desk.panels.close();
  }, [isReady]);

  return (
    // Files can be pasted and dropped anywhere in the text.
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
        <EditorProvider initialConfig={{ schemaDefinition: definition, initialValue: rest as never }}>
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
          <PortableTextEditable
            data-search-body={isReady ? "" : undefined}
            className={className}
            renderPlaceholder={() => <span className="empty">{node.kind === "folder" ? "[+ description]" : "text"}</span>}
            aria-label={`Text of ${node.name || "the front page"}`}
            spellCheck
          />
          {isReady && <TextPanel />}
          {isReady && <AddMedia onAdd={() => openGallery({ isBelow: true })} />}
        </EditorProvider>
      </Tools>
      {gallery ? (
        <Dialog title="Images, videos and HTML files" close={closeGallery} size="wide">
          <Gallery save={save} remove={desk.commands.removeMedium} onPick={(url) => insert([url])} onFiles={uploads.upload} />
          {uploadStatus}
        </Dialog>
      ) : (
        uploadStatus && <Notice>{uploadStatus}</Notice>
      )}
    </div>
  );
}
