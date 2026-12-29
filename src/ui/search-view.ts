// Rendering owns the search markers. Only this adapter handles browser ranges.
import { useLayoutEffect, type RefObject } from "react";
import { find, type Match, type SearchEntry } from "./rank.ts";

/** Match only the selected row. The index never reads display markup. */
function elements(listing: Element, url: string) {
  const entry = listing.querySelector(`[data-url="${CSS.escape(url)}"]`);
  const row = entry?.querySelector("[data-search-row]");
  if (!entry || !row) return;
  const blocks = [...entry.querySelectorAll("[data-search-field], [data-search-body] > :not(ul,ol), [data-search-body] > :is(ul,ol) > li")].filter(
    (el) => el.closest("[data-url]") === entry,
  );
  return { row, blocks };
}
/** Ranges for every place where one of the words starts a word in an element. */
function rangesOf(element: Element, words: string[]) {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    for (const word of words) {
      for (let from = 0; from < node.length; ) {
        const at = find(node.data.slice(from), word);
        if (at === -1) break;
        const range = new Range();
        range.setStart(node, from + at);
        range.setEnd(node, from + at + word.length);
        ranges.push(range);
        from += at + word.length;
      }
    }
  }
  return ranges;
}

export function useHighlight(listing: RefObject<HTMLElement | null>, item: SearchEntry | undefined, match: Match | undefined) {
  // Runs after the excerpt is on the page, because it is highlighted too.
  useLayoutEffect(() => {
    if (!item || !match || typeof Highlight === "undefined") return;
    const view = listing.current && elements(listing.current, item.url);
    if (!view) return;
    const { row, blocks } = view;
    if (match.words.length) {
      const ranges = [row, ...blocks].flatMap((element) => rangesOf(element, match.words));
      CSS.highlights.set("word", new Highlight(...ranges));
    } else if (match.passage !== -1) {
      const ranges = [row.querySelector("[data-search-match]"), blocks.find((block) => block.textContent?.trim() === item.passages[match.passage])].flatMap(
        (element) => {
          if (!element) return [];
          const range = new Range();
          range.selectNodeContents(element);
          return [range];
        },
      );
      CSS.highlights.set("passage", new Highlight(...ranges));
    }
    return () => {
      CSS.highlights.delete("word");
      CSS.highlights.delete("passage");
    };
  }, [item, match, listing]);
}
