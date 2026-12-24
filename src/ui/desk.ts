// What people who are logged in can do with the entries on the page.
import type { MouseEvent } from "react";
import { canChange } from "../auth/roles.ts";
import type { Node } from "../content/tree.ts";
import type { Result, SiteData } from "../server/api.ts";

export type Viewer = NonNullable<SiteData["viewer"]>;

export type Desk = {
  viewer: Viewer;
  /** Opens something new, as soon as it is in the tree. */
  onCreated: (entry: { id: string; url: string; isFolder: boolean }) => void;
  rename: (node: Node, name: string) => Promise<Result<unknown>>;
  /** All folders, in the order of the tree. */
  folders: Node[];
  /** Saves and closes whatever is being written. False if that failed. */
  finish: () => Promise<boolean>;
  /** Puts the cursor in the name. */
  startNaming: (node: Node) => void;
  move: (node: Node, folder: string) => Promise<Result<unknown>>;
  openHistory: (node: Node) => void;
  remove: (node: Node) => Promise<Result<unknown>>;
};

/** Whether someone can rename, move and delete an entry. */
export const mayMove = (node: Node, { viewer }: Desk) => node.id !== "feed" && canChange(viewer.role, node);

export const mayEdit = (node: Node, { viewer }: Desk) =>
  node.id !== "feed" && (node.kind === "folder" || node.kind === "note") && canChange(viewer.role, node);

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
