// Rendering owns the search markers. Only this adapter handles browser ranges.
import { useLayoutEffect, useState, type RefObject } from "react";
import { find, type Match, type SearchEntry } from "./rank.ts";

type Item = SearchEntry & { row: Element; blocks: Element[] };

function readItems(listing: Element) {
  const rows = new Map<Element, Item>();
  for (const row of listing.querySelectorAll("[data-search-row]")) {
    const entry = row.closest<HTMLElement>("[data-url]")!;
    const title = [...row.querySelectorAll("[data-search-title]")].map(label => label.textContent).join(" ");
    rows.set(entry, { url: entry.dataset.url!, title, passages: [], row, blocks: [] });
  }
  for (const source of listing.querySelectorAll("[data-search-field], [data-search-body]")) {
    const item = rows.get(source.closest("[data-url]")!);
    if (!item) continue;
    const blocks = source.hasAttribute("data-search-field") ? [source]
      : source.querySelectorAll(":scope > :not(ul, ol), :scope > :is(ul, ol) > li");
    for (const block of blocks) {
      if (!block.textContent?.trim()) continue;
      item.blocks.push(block);
      item.passages.push(block.textContent);
    }
  }
  return [...rows.values()];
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

export function useSearchEntries(listing: RefObject<HTMLElement | null>, site: object, searching: boolean) {
  const [items, setItems] = useState<Item[]>([]);
  // `site` changes when an entry was edited, and the page's text with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useLayoutEffect(() => {
    const { current } = listing;
    if (!searching || !current) return;
    const read = () => setItems(readItems(current));
    read();
    // Editors take the place of texts that a search opens, and people write in them.
    let frame = 0;
    const observer = new MutationObserver((changes) => {
      if (!changes.some(({ target }) => (target.parentElement ?? (target as Element)).closest("[data-search-editor], [data-search-field]"))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    });
    observer.observe(current, { subtree: true, childList: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [site, searching]);

  return items;
}

export function useHighlight(item: Item | undefined, match: Match | undefined) {
  // Runs after the excerpt is on the page, because it is highlighted too.
  useLayoutEffect(() => {
    if (!item || !match || typeof Highlight === "undefined") return;
    const { row, blocks } = item;
    if (match.words.length) {
      const ranges = [row, ...blocks].flatMap((element) => rangesOf(element, match.words));
      CSS.highlights.set("word", new Highlight(...ranges));
    } else if (match.passage !== -1) {
      const ranges = [row.querySelector("[data-search-match]"), blocks[match.passage]].flatMap((element) => {
        if (!element) return [];
        const range = new Range();
        range.selectNodeContents(element);
        return [range];
      });
      CSS.highlights.set("passage", new Highlight(...ranges));
    }
    return () => {
      CSS.highlights.delete("word");
      CSS.highlights.delete("passage");
    };
  }, [item, match]);

}
