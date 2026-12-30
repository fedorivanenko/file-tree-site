import { useEditor, useEditorSelector } from "@portabletext/editor";
import { getActiveAnnotations, getFocusTextBlock, isActiveAnnotation, isActiveDecorator, isSelectionCollapsed } from "@portabletext/editor/selectors";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icon.tsx";
import { Popup } from "./popup.tsx";

type Link = { _key: string; href?: string };

/** Over selected text: how it looks, or the address of its link. With only the cursor in a link, that address. */
export function TextPanel() {
  const editor = useEditor();
  const isCollapsed = useEditorSelector(editor, isSelectionCollapsed);
  const isLink = useEditorSelector(editor, isActiveAnnotation("link"));
  const active = useEditorSelector(editor, getActiveAnnotations).find(({ _type }) => _type === "link") as Link | undefined;
  // What is selected can also have a link in only a part of it.
  const link = isCollapsed || isLink ? active : undefined;
  /** The link whose address someone has asked for. */
  const [asked, setAsked] = useState<string | null>(null);
  const isAsked = link !== undefined && (!link.href || asked === link._key);
  const isAddress = link !== undefined && (isAsked || isCollapsed);
  return (
    <Popup
      label={isAddress ? "Link" : "Format"}
      width={isAddress ? 340 : 120}
      isFor={(selection) => (selection.isCollapsed ? link !== undefined : selection.toString().trim() !== "")}
    >
      {isAddress ? (
        <Address key={link._key + link.href} link={link} isAsked={isAsked} onLeave={() => setAsked(null)} />
      ) : (
        <Format
          isLink={isLink}
          onLink={() => {
            if (link) setAsked(link._key);
            else editor.send({ type: "annotation.add", annotation: { name: "link", value: { href: "" } } });
          }}
        />
      )}
    </Popup>
  );
}

function Format({ isLink, onLink }: { isLink: boolean; onLink: () => void }) {
  const editor = useEditor();
  const isItalic = useEditorSelector(editor, isActiveDecorator("em"));
  const isBold = useEditorSelector(editor, isActiveDecorator("strong"));
  const button = (label: string, isOn: boolean, onClick: () => void, children: ReactNode) => (
    // The focus stays in the text, or nothing would be selected any more.
    <button type="button" tabIndex={-1} aria-label={label} title={label} aria-pressed={isOn} onMouseDown={(event) => event.preventDefault()} onClick={onClick}>
      {children}
    </button>
  );
  return (
    <>
      {button("Italic", isItalic, () => editor.send({ type: "decorator.toggle", decorator: "em" }), <em>i</em>)}
      {button("Bold", isBold, () => editor.send({ type: "decorator.toggle", decorator: "strong" }), <strong>b</strong>)}
      {button("Link", isLink, onLink, <Icon name="link" />)}
    </>
  );
}

/** Nothing else on the page shows it. Without an address, the link goes away. */
function Address({ link, isAsked, onLeave }: { link: Link; isAsked: boolean; onLeave: () => void }) {
  const editor = useEditor();
  const block = useEditorSelector(editor, getFocusTextBlock);
  const field = useRef<HTMLInputElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it takes the place of the buttons
  useEffect(() => {
    if (isAsked) field.current?.select();
  }, []);

  const save = (href: string) => {
    if (!block || (href && href.trim() === link.href)) return;
    if (href.trim()) editor.send({ type: "annotation.set", at: [...block.path, "markDefs", { _key: link._key }], props: { href: href.trim() } });
    else editor.send({ type: "annotation.remove", annotation: { name: "link" } });
  };
  return (
    <input
      ref={field}
      className="link-field"
      defaultValue={link.href}
      placeholder="address or site path"
      aria-label="Address of the link"
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      onBlur={(event) => {
        save(event.target.value);
        onLeave();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        // Leaving it saves it.
        editor.send({ type: "focus" });
      }}
    />
  );
}
