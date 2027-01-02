// The address holds everything that is open, folders and files alike:
//   /software/kbs/                      that entry and the folders around it
//   /?open=collabs,collabs/alkamind,CONTACT        any other combination
// A search is added as `q`, and `result` when it is not at the first one.
// `full` is what is open in a dialog: a note, or the file of an image, video or page.
// Folders that are only open to reveal a result are not part of the address;
// they follow from the search.
import type { Features } from "../content/features.ts";
import { AUDIO, canonical, isMedium, PAGE } from "../content/paths.ts";
import type { Node } from "../content/tree.ts";

type Values = Record<string, string | undefined>;

/** Plain text values, unlike the router's own JSON. */
export const parseSearch = (search: string): Values => Object.fromEntries(new URLSearchParams(search));

export function stringifySearch(values: Values) {
  const text = Object.entries(values)
    .filter(([, value]) => value)
    .map(
      ([key, value]) =>
        `${key}=${encodeURIComponent(value as string)
          .replaceAll("%2C", ",")
          .replaceAll("%2F", "/")}`,
    )
    .join("&");
  return text && `?${text}`;
}

export type Address = { open: string[]; query: string; result: number; full: string | null };

/** Sounds have nothing to see in a dialog. */
const isVisible = (path: string) => isMedium(path) && !AUDIO.test(path);

/** What the dialog shows for an entry, if it can be in one. */
export const fullOf = ({ kind, url, raw }: Node) => (kind === "note" ? url : raw && isVisible(raw) ? raw : null);

export const canFill = ({ full, live }: Features, url: string) => full && (live || !PAGE.test(url));

/** Whether an address is that of an entry or of something in it. */
export const isWithin = (url: string, entry: string) => url === entry || (entry.endsWith("/") && url.startsWith(entry));

/** The entry at a URL and the folders around it. */
export const pathTo = (urls: string[], url: string) => urls.filter((each) => url.startsWith(each));

/**
 * `urls` are all entries that can be open, in the order of the tree. `moves` lead
 * from addresses that nothing has any more to the ones of today.
 */
export function readAddress(urls: string[], pathname: string, search: Values, moves: { from: string; to: string }[] = []): Address {
  const { open, q = "", result = "1", full = "" } = search;
  const known = new Set(urls);
  const follow = (url: string) => moves.reduce((at, { from, to }) => (!known.has(at) && isWithin(at, from) ? to + at.slice(from.length) : at), url);
  const named = open === undefined ? null : new Set(open.split(",").map((name) => follow(canonical(`/${name}/`))));
  // Without the first slashes, or it could lead to another site.
  const shown = canonical(`/${full.replace(/^\/+|\/+$/g, "")}`);
  const note = follow(`${shown}/`);
  return {
    full: isVisible(shown) ? shown : known.has(note) ? note : null,
    open: named ? urls.filter((url) => named.has(url)) : pathTo(urls, follow(canonical(pathname))),
    query: q,
    result: Math.max(0, (Number.parseInt(result, 10) || 1) - 1),
  };
}

export function writeAddress(urls: string[], { open, query, result, full }: Address) {
  const sorted = urls.filter((url) => open.includes(url));
  const last = sorted.at(-1) ?? "/";
  // One entry's own path describes everything that is open, or a list does.
  const isSingle = sorted.join() === pathTo(urls, last).join();
  const names = sorted.map((url) => decodeURIComponent(url.slice(1, -1)));
  return (
    (isSingle ? last : "/") +
    stringifySearch({
      open: isSingle ? undefined : names.join(),
      q: query.trim(),
      result: query.trim() && result ? String(result + 1) : undefined,
      full: full ? decodeURIComponent(full.replace(/^\/|\/$/g, "")) : undefined,
    })
  );
}
