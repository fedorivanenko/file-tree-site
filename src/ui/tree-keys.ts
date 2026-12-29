import { template } from "./template.ts";
import { useEffect, type RefObject } from "react";
import type { useSearch } from "./search.ts";

function moveFocus(event: KeyboardEvent, target: HTMLElement, list: HTMLElement) {
  if (!target.matches("a[data-search-title], a.entry") || event.shiftKey || !list.contains(target)) return;
  const links = [...list.querySelectorAll<HTMLElement>("a[data-search-title], a.entry")].filter((a) => a.getClientRects().length);
  const index = links.indexOf(target);
  const expanded = target.getAttribute("aria-expanded");
  const parent = target.closest("li")?.parentElement?.closest("li");
  let next: HTMLElement | null | undefined;
  switch (event.key) {
    case "ArrowDown":
      next = links[index + 1];
      break;
    case "ArrowUp":
      next = links[index - 1];
      break;
    case "Home":
      next = links[0];
      break;
    case "End":
      next = links.at(-1);
      break;
    case "ArrowRight":
      if (expanded === "false") target.click();
      else if (target.closest("li")?.contains(links[index + 1])) next = links[index + 1];
      break;
    case "ArrowLeft":
      if (expanded === "true") target.click();
      else next = parent?.querySelector("a[data-search-title]");
      break;
    case " ":
      target.click();
      break;
    default:
      return;
  }
  event.preventDefault();
  next?.focus();
}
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
      if (canEdit && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === template.keys.edit) {
        event.preventDefault();
        toggleMode();
        return;
      }
      if (full || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement;
      if (listing.current) moveFocus(event, target, listing.current);
      if (target !== input.current) {
        if (event.key !== template.keys.search || !input.current || target.isContentEditable || target.closest("input, textarea, select")) return;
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
