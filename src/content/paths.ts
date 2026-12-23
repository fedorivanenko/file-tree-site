import { Problem } from "../db/problem.ts";

export const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
export const VIDEO = /\.(mp4|m4v|webm|mov)$/i;
export const NOTE = /\.(md|txt)$/i;

/** First parts of addresses that the app itself uses. */
const RESERVED = new Set(["admin", "api", "assets", "invite", "login", "_serverfn", "feed.xml", "icon.svg", "robots.txt"]);

export type Kind = "folder" | "note" | "file";

export const kindOf = (path: string): Kind =>
  path === "" || path.endsWith("/") ? "folder" : NOTE.test(path) ? "note" : "file";

/** The folder that holds an entry: "a/b/c.md" → "a/b/", "a/" → "". */
export const parentOf = (path: string) => path.replace(/[^/]+\/?$/, "");

/** The last part of a path, with the slash of a folder. */
export const nameOf = (path: string) => /[^/]*\/?$/.exec(path)?.[0] ?? "";

export const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** Notes, images and videos open inside the tree, at their name without its extension. */
export function urlOf(path: string) {
  const opens = [NOTE, IMAGE, VIDEO].some((type) => type.test(path));
  return `/${encodePath(opens ? path.replace(/\.[^.]+$/, "/") : path)}`;
}

/** Addresses can be escaped in more than one way; this picks the one urlOf uses. */
export function canonical(pathname: string) {
  try {
    return pathname.split("/").map((part) => encodeURIComponent(decodeURIComponent(part))).join("/");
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
  const first = urlOf(path).split("/")[1].toLowerCase();
  if (RESERVED.has(first)) throw new Problem(`"${first}" is used by the site itself. Choose another name.`);
}
