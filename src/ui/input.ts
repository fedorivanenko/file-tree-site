// Small helpers for clicks, taps and cursors.
import type { MouseEvent } from "react";

/** What is being saved outside of the text, or undefined if that failed. */
export const saving = { now: Promise.resolve(true) as Promise<unknown> };

/** Saves the line that is being written. False if that failed. */
export async function finishLine() {
  (document.activeElement as HTMLElement | null)?.blur();
  return (await saving.now) !== undefined;
}

/** A plain click, and not the end of selecting something to copy. */
export const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && getSelection()?.isCollapsed !== false;

/** What the last press on the page was made with. */
export const pointer = { type: "" };

/**
 * Phones only show their keyboard right after a tap, and the text takes a moment
 * to become writable. Until then the focus is in a field that nobody sees.
 */
export function summonKeyboard() {
  if (pointer.type !== "touch") return;
  const field = document.createElement("input");
  field.className = "waiting";
  document.body.appendChild(field);
  field.focus({ preventScroll: true });
  setTimeout(() => field.remove(), 3000);
}

/** Puts the cursor where someone clicked, or at the end. */
export function placeCursor(element: HTMLElement, at: { x: number; y: number } | null) {
  const selection = getSelection();
  const found = at && document.caretPositionFromPoint?.(at.x, at.y);
  if (found && element.contains(found.offsetNode)) selection?.collapse(found.offsetNode, found.offset);
  else if (!at || !element.contains(selection?.anchorNode ?? null)) {
    selection?.selectAllChildren(element);
    selection?.collapseToEnd();
  }
}
