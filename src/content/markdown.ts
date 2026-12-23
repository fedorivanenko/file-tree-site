import { Marked, type Token } from "marked";
import { VIDEO } from "./paths.ts";
import type { Meta } from "./source.ts";

export const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string,
  );

export type Target = { url: string; raw: string; width?: number | null; height?: number | null };
/** Finds what a relative link points to, or nothing if it is missing or hidden. */
export type Resolve = (href: string) => Target | undefined;

const EXTERNAL = /^(https?:|mailto:|tel:|#)/i;

/**
 * HTML in the source is shown as text and links are limited to safe kinds, so
 * that nobody who can write a draft can run code in an editor's browser.
 */
export function createRenderer(resolve: Resolve) {
  const address = (href: string) => {
    if (EXTERNAL.test(href)) return href;
    const [, path, hash] = /^([^#]*)(.*)$/s.exec(href) as RegExpExecArray;
    const target = resolve(path);
    return target && target.url + hash;
  };
  return new Marked({
    renderer: {
      html: ({ text }) => escape(text),
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const url = address(href);
        if (!url) return `<span class="broken" title="${escape(href)} is missing or hidden">${text}</span>`;
        return `<a href="${escape(url)}"${title ? ` title="${escape(title)}"` : ""}>${text}</a>`;
      },
      image({ href, text }) {
        if (/^https:/i.test(href)) return `<img src="${escape(href)}" alt="${escape(text)}" loading="lazy">`;
        const target = resolve(href);
        if (!target) return `<span class="broken" title="${escape(href)} is missing or hidden">${escape(text || href)}</span>`;
        // A link around a video would get in the way of its controls.
        if (VIDEO.test(target.raw)) return renderMedia(target, text);
        return `<a href="${escape(target.url)}">${renderMedia(target, text)}</a>`;
      },
    },
  });
}

/** The dimensions let the browser reserve space before it loads. */
export function renderMedia({ raw, width, height }: Target, alt: string) {
  const size = width && height ? ` width="${width}" height="${height}"` : "";
  if (VIDEO.test(raw)) {
    // Every page has the whole tree, so nothing is loaded before its entry opens; see tree.tsx.
    return `<video src="${escape(raw)}" aria-label="${escape(alt)}"${size} controls playsinline preload="none"></video>`;
  }
  return `<img src="${escape(raw)}" alt="${escape(alt)}"${size} loading="lazy">`;
}

export function renderText(body: string) {
  const html = escape(body).replace(
    /https?:\/\/[^\s<]+|[\w.+-]+@[\w-]+\.[\w.-]+\w/g,
    (match) => `<a href="${match.startsWith("http") ? match : `mailto:${match}`}">${match}</a>`,
  );
  return `<pre class="text">${html}</pre>`;
}

const SHORTEST = 40;

/** Without the runs of symbols that text files use for drawings. */
const legible = (text: string) => text.replace(/(?<!\S)[^\p{L}\p{N}\s]+(?!\S)\s*/gu, "");

const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(amp|lt|gt|quot|#39);/g,
      (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[name] as string,
    )
    .replace(/\s+/g, " ")
    .trim();

const inline = createRenderer(() => undefined);

/**
 * The parts of a note that search can find: one for its title and summary, then
 * its paragraphs and list items. The page finds them again by their text.
 * Fragments say too little on their own and would match almost anything.
 */
export function passagesOf(note: { title: string; isText: boolean; meta: Meta; body: string }) {
  const { title, isText, meta, body } = note;
  const texts = isText
    ? [body.replace(/\s+/g, " ").trim()]
    : inline
        .lexer(body)
        .filter(({ type }) => !["space", "heading", "code", "hr", "def"].includes(type))
        .flatMap((token) =>
          token.type === "list"
            ? token.items.map((item: { tokens: Token[] }) => plain(inline.parser(item.tokens)))
            : plain(inline.parser([token])),
        );
  return [
    ...(meta.summary ? [{ text: "", content: `${title}. ${meta.summary}` }] : []),
    ...texts
      .filter((text: string) => legible(text).length >= SHORTEST)
      .map((text: string) => ({ text, content: `${title}. ${legible(text)}` })),
  ];
}
