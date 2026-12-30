import { useEditor } from "@portabletext/editor";
import { type RefObject, useEffect, useRef, useState } from "react";

export type Spot = { top: number; left: number; isAbove?: boolean };

/** Milliseconds. The editor follows the selection of the page up to 100 later, and would act on the one before. */
const SETTLED = 120;

/**
 * Where to show something that follows the cursor or the selection of an editor, or null to hide it.
 * `find` answers in the coordinates of the window, and only runs while the editor has the focus.
 * While the focus is in `own`, it stays where it is.
 */
export function useBesideText(find: (text: HTMLElement, selection: Selection) => Spot | null, own?: RefObject<HTMLElement | null>) {
  const editor = useEditor();
  const [spot, setSpot] = useState<Spot | null>(null);
  const latest = useRef(find);
  latest.current = find;

  useEffect(() => {
    const text = editor.dom.getEditorElement() as HTMLElement | null;
    const around = text?.closest(".writer, .line");
    if (!text || !around) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** What is still being selected would have things jumping around it. */
    let isPressed = false;
    const find = () => {
      const selection = getSelection();
      if (document.activeElement !== text || !selection?.focusNode || !text.contains(selection.focusNode)) return null;
      if (isPressed && !selection.isCollapsed) return null;
      const found = latest.current(text, selection);
      const { top, left } = around.getBoundingClientRect();
      return found && { ...found, top: found.top - top, left: found.left - left };
    };
    const isOwn = () => own?.current?.contains(document.activeElement);
    /** Goes away at once from where it no longer belongs, and comes back when the editor knows the new place. */
    const measure = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = requestAnimationFrame(() => {
        if (isOwn()) return;
        const next = find();
        setSpot((now) => (next && now?.top === next.top && now.isAbove === next.isAbove ? now : null));
      });
      timer = setTimeout(() => {
        if (isOwn()) return;
        const next = find();
        // Beside a cursor that moves along its line, it stays.
        const isCursor = getSelection()?.isCollapsed;
        setSpot((now) => (next && now?.top === next.top && now.isAbove === next.isAbove && (isCursor || now.left === next.left) ? now : next));
      }, SETTLED);
    };
    measure();
    let width = text.clientWidth;
    const resized = new ResizeObserver(() => {
      // Typing only changes the height.
      if (width !== text.clientWidth && !isOwn()) setSpot(null);
      width = text.clientWidth;
      measure();
    });
    resized.observe(text);
    const control = new AbortController();
    const { signal } = control;
    text.addEventListener("input", measure, { signal });
    text.addEventListener("pointerdown", () => (isPressed = true), { signal });
    for (const type of ["pointerup", "pointercancel"])
      document.addEventListener(
        type,
        () => {
          isPressed = false;
          measure();
        },
        { signal, capture: true },
      );
    for (const type of ["selectionchange", "focusin", "focusout"]) document.addEventListener(type, measure, { signal });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      resized.disconnect();
      control.abort();
    };
  }, [editor, own]);
  return spot;
}
