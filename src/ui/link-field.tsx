import { useEditor, useEditorSelector } from "@portabletext/editor";
import { getActiveAnnotations, getFocusTextBlock } from "@portabletext/editor/selectors";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** The address of the link that the cursor is in, which nothing else on the page shows. */
export function LinkField() {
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
      list="internal-links"
      placeholder="address or site path"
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
