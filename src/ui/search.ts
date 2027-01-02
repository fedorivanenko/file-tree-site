// Search results in place, one at a time and best first. Entries that contain
// the words appear at once. Matches by meaning are added after them when the
// server answers; without it, search still works.
import { type RefObject, useEffect, useMemo, useState } from "react";
import { textOf } from "../content/document.ts";
import type { Site } from "../content/tree.ts";
import { useHighlight } from "./search-view.ts";
import { isStatic } from "../content/paths.ts";
import { find, type Match, rank } from "./rank.ts";

/** How long typing has to pause before the server is asked. */
const PAUSE = 250;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** One line of the passage that matched, starting shortly before the match. */
function excerpt(passage: string, words: string[]) {
  const text = tidy(passage);
  const at = Math.min(...words.map((word) => find(text, word)).filter((index) => index !== -1));
  if (!Number.isFinite(at) || at < 40) return text;
  return `… ${text.slice(text.indexOf(" ", at - 25) + 1)}`;
}

type Related = { query: string; found: { url: string; text: string }[] };

export function useSearch(site: Site, query: string, result: number, listing: RefObject<HTMLElement | null>) {
  const text = query.trim();
  const searching = text.length >= 2;
  const items = useMemo(
    () =>
      searching
        ? site.nodes.map((node) => ({
            url: node.url,
            title: node.name + " " + node.summary,
            summary: node.summary,
            passages: node.state?.text
              ? [...node.state.text.attributes.map(([key, value]) => key + " " + textOf(value)), ...node.state.text.content.map(textOf)]
              : (node.passages ?? []),
          }))
        : [],
    [site, searching],
  );
  const [related, setRelated] = useState<Related | null>(null);

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      let found: Related["found"] = [];
      try {
        if (isStatic) throw new Error("There is nobody to ask");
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

  useHighlight(listing, item, match);
  const overview = useMemo(() => {
    const byUrl = new Map(items.map((item) => [item.url, item]));
    return results.map(({ url, passage, words }) => {
      const item = byUrl.get(url);
      const sample = item?.passages[passage] ?? item?.summary ?? "";
      return { url, sample: excerpt(sample, words).slice(0, 120) };
    });
  }, [items, results]);
  return { overview, searching, isComplete, count: results.length, index, current: match?.url, line };
}
