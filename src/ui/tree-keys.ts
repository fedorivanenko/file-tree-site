import { useEffect, type RefObject } from "react";
import type { useSearch } from "./search.ts";

export function useTreeKeys(
  input: RefObject<HTMLInputElement | null>,
  listing: RefObject<HTMLUListElement | null>,
  search: ReturnType<typeof useSearch>,
  step: (direction: number) => void,
  full: string | null,
  canEdit: boolean,
  toggleMode: () => void,
) {
  // On every render, so that the keys always see what is on the page now.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (canEdit && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === "e") {
        event.preventDefault();
        toggleMode();
        return;
      }
      if (full || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement;
      if (target !== input.current) {
        if (event.key !== "/" || !input.current || target.isContentEditable || target.closest("input, textarea, select")) return;
        event.preventDefault();
        input.current.select();
      } else if (search.count > 1 && !event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        step(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const url = CSS.escape(search.current ?? "");
        const row = listing.current?.querySelector<HTMLElement>(`li[data-url="${url}"] .row`);
        (row?.querySelector("a") ?? row)?.click();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });
}
