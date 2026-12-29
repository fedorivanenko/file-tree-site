import { type RefObject, useEffect, useRef } from "react";

/** Esc and clicks elsewhere close a menu. That is all they do, whatever is below it. */
export function useDismiss(isOpen: boolean, box: RefObject<Element | null>, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!isOpen) return;
    const dismiss = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    const onClick = (event: Event) => !box.current?.contains(event.target as Element) && dismiss(event);
    const onKeyDown = (event: KeyboardEvent) => event.key === "Escape" && !box.current?.querySelector("dialog[open]") && dismiss(event);
    addEventListener("click", onClick, true);
    addEventListener("keydown", onKeyDown, true);
    return () => {
      removeEventListener("click", onClick, true);
      removeEventListener("keydown", onKeyDown, true);
    };
  }, [isOpen, box]);
}
