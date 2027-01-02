import { Problem } from "../db/problem.ts";

/**
 * Where the site is below its domain: "" almost always, or "/project" on GitHub Pages. Everything
 * here and in the router has addresses without it; it is only added to what browsers get.
 */
export const BASE = (import.meta.env?.BASE_URL ?? "/").replace(/\/$/, "");
export const based = (url: string) => (url.startsWith("/") ? BASE + url : url);
/** A copy that is only files. Nothing can be asked of a server: nobody logs in, and search only finds words. */
export const isStatic = typeof __STATIC__ !== "undefined" && __STATIC__;
/** The opposite of `based`, for what browsers say. */
export const unbased = (pathname: string) => (pathname.startsWith(`${BASE}/`) ? pathname.slice(BASE.length) : pathname);

export const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
/** The pictures that other sites can show with a link. */
export const SOCIAL = /\.(png|jpe?g|webp|gif)$/i;
export const VIDEO = /\.(mp4|m4v|webm|mov)$/i;
export const AUDIO = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i;
/** Pages with scripts of their own. They run in a frame that can't reach the site; see server/handler.ts. */
export const PAGE = /\.html?$/i;
/** Whether a file is shown and not only linked. */
export const isMedium = (path: string) => IMAGE.test(path) || VIDEO.test(path) || AUDIO.test(path) || PAGE.test(path);
/** Digits after a dot are part of a name, like in "v1.2". */
const EXTENSION = /\.(?!\d+$)[a-z\d]+$/i;

/** Notes have no extension, which is how they differ from files. */
const isNote = (path: string) => !EXTENSION.test(path);

/** Whether an address is that of an original file. Everything else opens in the tree. */
export const isFileAddress = (pathname: string) => EXTENSION.test(pathname);

/** A name without its extension, if it has one. */
export const baseOf = (name: string) => name.replace(EXTENSION, "");

/** Where images, videos, sounds and HTML files are that belong to texts and not to the tree; see media.ts. */
export const MEDIA = "media/";
const isMedia = (path: string) => /^media\/[^/]+$/.test(path) && isMedium(path);

/** First parts of addresses that the app itself uses. */
const RESERVED = new Set([
  "admin",
  "api",
  "assets",
  "connect",
  "invite",
  "login",
  "mcp",
  "media",
  "_serverfn",
  "apple-touch-icon.png",
  "favicon.ico",
  "feed.xml",
  "icon.svg",
  "robots.txt",
  "sitemap.xml",
]);

export type Kind = "folder" | "note" | "file" | "media";

export const kindOf = (path: string): Kind => (path === "" || path.endsWith("/") ? "folder" : isNote(path) ? "note" : isMedia(path) ? "media" : "file");

/** The folder that holds an entry: "a/b/c" → "a/b/", "a/" → "". */
export const parentOf = (path: string) => path.replace(/[^/]+\/?$/, "");

/** The last part of a path, with the slash of a folder. */
export const nameOf = (path: string) => /[^/]*\/?$/.exec(path)?.[0] ?? "";

export const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

const LINES = 24;
/** How many lines tall an HTML file is in a text: 30 for "/demo.html#height=30". */
export const linesOf = (src: string) => Math.min(100, Math.max(4, Number(/#height=(\d{1,4})$/.exec(src)?.[1] ?? LINES)));
export const withLines = (src: string, lines: number) => `${src.replace(/#.*$/, "")}#height=${lines}`;
/** The shape of an HTML file that is as wide as the text: "16:9" for "/demo.html#ratio=16:9". */
export const ratioOf = (src: string) => /#ratio=([1-9]\d?:[1-9]\d?)$/.exec(src)?.[1];
export const withRatio = (src: string, ratio: string) => `${src.replace(/#.*$/, "")}#ratio=${ratio}`;
/** What the stylesheet needs to know about its size. */
export const sizeOfPage = (src: string): [name: "--ratio" | "--lines", value: string] => {
  const ratio = ratioOf(src);
  return ratio ? ["--ratio", ratio.replace(":", "/")] : ["--lines", String(linesOf(src))];
};

/** Notes, images, videos, sounds and HTML files open inside the tree, at their name without its extension. */
export function urlOf(path: string) {
  if (isMedia(path)) return `/${encodePath(path)}`;
  if (isMedium(path)) return `/${encodePath(path.replace(/\.[^.]+$/, "/"))}`;
  return `/${encodePath(path)}${kindOf(path) === "note" ? "/" : ""}`;
}

/** The picture that other sites show with a link to a page. */
export const previewOf = (url: string) => `/api/preview${url.replace(/\/$/, "")}.png`;

/** Addresses can be escaped in more than one way; this picks the one urlOf uses. */
export function canonical(pathname: string) {
  try {
    return pathname
      .split("/")
      .map((part) => encodeURIComponent(decodeURIComponent(part)))
      .join("/");
  } catch {
    return pathname;
  }
}

export function checkPath(path: string) {
  const names = path.replace(/\/$/, "").split("/");
  for (const name of names) {
    if (!/^[\p{L}\p{N}_][\p{L}\p{N} ._-]{0,99}$/u.test(name) || /[ .]$/.test(name)) {
      throw new Problem(`"${name}" can't be a name. Use letters, numbers, spaces, dots, - and _.`);
    }
  }
  if (isMedia(path)) return;
  const first = urlOf(path).split("/")[1].toLowerCase();
  if (RESERVED.has(first)) throw new Problem(`"${first}" is used by the site itself. Choose another name.`);
}
