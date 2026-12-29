// Finds entries that contain every word of a query. Matches by meaning come
// from the server; see search.ts.

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Where a word starts in a text, matching from the start of words only. */
export function find(text: string, word: string) {
  const lower = text.toLowerCase();
  for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{L}\p{N}]/u.test(lower[at - 1])) return at;
  }
  return -1;
}

/** `passage` is the index of the one that matched best, or -1 for the title. */
export type Match = { url: string; passage: number; words: string[] };

export type SearchEntry = { url: string; title: string; passages: string[] };

/** The entries that match, best first. */
export function rank(items: SearchEntry[], query: string): Match[] {
  const words = wordsOf(query);
  if (!words.length || query.trim().length < 2) return [];
  return items
    .flatMap(({ url, title, passages }) => {
      const texts = [title, ...passages];
      const scores = texts.map(() => 0);
      const isMatch = words.every((word) => {
        let found = false;
        texts.forEach((text, index) => {
          if (find(text, word) === -1) return;
          found = true;
          scores[index] += index === 0 ? 3 : 1;
        });
        return found;
      });
      if (!isMatch) return [];
      const passage = scores.indexOf(Math.max(...scores)) - 1;
      return [{ url, passage, words, score: scores.reduce((sum, value) => sum + value, 0) }];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ url, passage, words }) => ({ url, passage, words }));
}
