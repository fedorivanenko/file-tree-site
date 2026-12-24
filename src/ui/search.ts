// Search results in place, one at a time and best first. Entries that contain
// the words appear at once. Matches by meaning are added after them when the
// server answers; without it, search still works.
import { type RefObject, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { Site } from "../content/tree.ts";
import { find, type Match, rank } from "./rank.ts";

/** How long typing has to pause before the server is asked. */
const PAUSE = 250;

type Item = { url: string; title: string; passages: string[]; row: Element; blocks: Element[] };

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** The text of an entry, rendered or in an editor. */
const TEXT = ":is(:scope > details > div > .content, :scope > details > div > .writer .content)";

/** Reads the text that is on the page, which is also what gets highlighted. */
function readItems(listing: Element): Item[] {
  return [...listing.querySelectorAll<HTMLElement>("li[data-url]")].map((li) => {
    const row = li.querySelector(".row") as Element;
    const blocks = [
      ...li.querySelectorAll(
        `${TEXT} > :not(ul, ol), ${TEXT} > * > li, :scope > details > div > .metadata > div:not(.own)`,
      ),
    ].filter((block) => block.textContent?.trim() && !block.closest(".preparing > .content + .content"));
    return {
      url: li.dataset.url as string,
      title: [...row.querySelectorAll(".name, .summary")].map((label) => label.textContent).join(" "),
      passages: blocks.map((block) => block.textContent ?? ""),
      row,
      blocks,
    };
  });
}

/** One line of the passage that matched, starting shortly before the match. */
function excerpt(passage: string, words: string[]) {
  const text = tidy(passage);
  const at = Math.min(...words.map((word) => find(text, word)).filter((index) => index !== -1));
  if (!Number.isFinite(at) || at < 40) return text;
  return `… ${text.slice(text.indexOf(" ", at - 25) + 1)}`;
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

type Related = { query: string; found: { url: string; text: string }[] };

export function useSearch(site: Site, query: string, result: number, listing: RefObject<HTMLElement | null>) {
  const text = query.trim();
  const searching = text.length >= 2;
  const [items, setItems] = useState<Item[]>([]);
  const [related, setRelated] = useState<Related | null>(null);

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
      if (!changes.some(({ target }) => (target.parentElement ?? (target as Element)).closest(".writer, .line"))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    });
    observer.observe(current, { subtree: true, childList: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [site, searching]);

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      let found: Related["found"] = [];
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`, { signal });
        if (response.ok) found = ((await response.json()) as { results: Related["found"] }).results;
      } catch {
        // Exact matches are still there.
      }
      if (!signal.aborted) setRelated({ query: text, found });
    }, PAUSE);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, searching]);

  const isComplete = related?.query === text;
  const results = useMemo<Match[]>(() => {
    if (!searching) return [];
    const exact = rank(items, text);
    const known = new Set(exact.map(({ url }) => url));
    const more = isComplete ? related.found : [];
    return [
      ...exact,
      ...more.flatMap(({ url, text }) => {
        const item = items.find((item) => item.url === url);
        if (!item || known.has(url)) return [];
        return [{ url, passage: item.passages.findIndex((passage) => tidy(passage) === text), words: [] }];
      }),
    ];
  }, [items, text, searching, isComplete, related]);

  const index = results[result] ? result : 0;
  const match = results[index];
  const item = match && items.find(({ url }) => url === match.url);
  const line = item && match.passage !== -1 ? excerpt(item.passages[match.passage] ?? "", match.words) : null;

  // Runs after the excerpt is on the page, because it is highlighted too.
  useLayoutEffect(() => {
    if (!item || !match || typeof Highlight === "undefined") return;
    const { row, blocks } = item;
    if (match.words.length) {
      const ranges = [row, ...blocks].flatMap((element) => rangesOf(element, match.words));
      CSS.highlights.set("word", new Highlight(...ranges));
    } else if (match.passage !== -1) {
      const ranges = [row.querySelector(".match"), blocks[match.passage]].flatMap((element) => {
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

  return { searching, isComplete, count: results.length, index, current: match?.url, line };
}
