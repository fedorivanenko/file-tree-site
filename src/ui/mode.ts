// Switches between edit and preview, and keeps the reader's place on the page.
import { useRouter } from "@tanstack/react-router";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { getSite } from "../server/api.ts";
import { modeCookie } from "../server/mode.ts";
import { useAction } from "./action.ts";
import { reload } from "./shown.ts";

/**
 * The rows and where they are. First the one whose text is being read, which is
 * the last one above the middle, then those around it.
 */
function placesOf(listing: Element | null) {
  const middle = innerHeight / 2;
  const distance = (top: number) => (top <= middle ? middle - top : top * 1000);
  return [...(listing?.querySelectorAll(".row") ?? [])]
    .filter((row) => row.getClientRects().length > 0)
    .map((row) => ({ row, top: row.getBoundingClientRect().top }))
    .sort((a, b) => distance(a.top) - distance(b.top));
}

function remember(isEditing: boolean) {
  // biome-ignore lint/suspicious/noDocumentCookie: Safari has no other way for sites without HTTPS
  document.cookie = modeCookie(isEditing);
}

/** `before` saves what is being written, and answers false if that failed. */
export function useMode(isEditing: boolean, listing: RefObject<Element | null>, before: () => Promise<boolean>) {
  const router = useRouter();
  const { busy, problem, run } = useAction();
  const places = useRef<ReturnType<typeof placesOf>>([]);
  const scrolled = useRef({ now: 0, before: 0, after: -1 });

  const toggle = async () => {
    if (busy || !(await before())) return;
    remember(!isEditing);
    // Asked first, because the page would show an error if the site can't be reached.
    if (!(await run(async () => ({ ok: true, value: await getSite() })))) return remember(isEditing);
    places.current = placesOf(listing.current);
    scrolled.current.now = scrollY;
    await reload(router);
  };

  // Tools come and go above what is being read, which should not move.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the mode changes
  useLayoutEffect(() => {
    if (!places.current.length) return;
    const { now, before, after } = scrolled.current;
    // Drafts are gone in the preview, so the first row that is still there counts.
    const place = places.current.find(({ row }) => row.isConnected && row.getClientRects().length > 0);
    places.current = [];
    // Back without having scrolled means back to the same place.
    if (now === after) scrollTo({ top: before });
    // At the very top, the introduction is what is being read.
    else if (place && now > 0) scrollBy(0, place.row.getBoundingClientRect().top - place.top);
    scrolled.current = { now, before: now, after: scrollY };
  }, [isEditing]);

  return { busy, problem, toggle };
}
