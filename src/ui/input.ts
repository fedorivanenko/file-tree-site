// Small helpers for clicks, taps and cursors.
import { based } from "../content/paths.ts";
import { announce } from "./feedback.tsx";
import type { MouseEvent } from "react";

/** A plain click, and not the end of selecting something to copy. */
export const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && getSelection()?.isCollapsed !== false;

/** Copies a full address. False if the browser doesn't allow it. */
export const copyLink = (url: string) =>
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(new URL(based(url), window.location.origin).href))
    .then(
      () => {
        announce("Link copied");
        return true;
      },
      () => {
        announce("Copy failed. Select the address and copy it by hand.");
        return false;
      },
    );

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
