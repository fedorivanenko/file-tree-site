// Turns documents into HTML. The editor shows the same elements; see ui/writer.tsx.
import { toHTML } from "@portabletext/to-html";
import { type Block, type Document, type Mark, textOf } from "./document.ts";
import { readable } from "./links.ts";
import { AUDIO, based, nameOf, PAGE, sizeOfPage, VIDEO } from "./paths.ts";

export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);

export type Target = { url: string; raw: string; width?: number | null; height?: number | null };
/** Finds what a relative link points to, or nothing if it is missing or hidden. */
export type Resolve = (href: string, use: "link" | "embed") => Target | undefined;

const EXTERNAL = /^(https?:|mailto:|tel:|#)/i;

/** Loads once it can be seen. The page's own styles hide it where live HTML is off. */
const renderPage = ({ raw }: Target, alt: string, src = "") =>
  `<iframe src="${escape(based(raw))}" title="${escape(alt)}" sandbox="allow-scripts" loading="lazy" style="${sizeOfPage(src).join(":")}"></iframe>`;

/** The dimensions let the browser reserve space before it loads. */
export function renderMedia({ raw, width, height }: Target, alt: string) {
  const size = width && height ? ` width="${width}" height="${height}"` : "";
  if (PAGE.test(raw)) return renderPage({ url: raw, raw }, alt);
  if (VIDEO.test(raw)) {
    // With scripts it gets controls that look like the page; see ui/media-player.ts.
    // Every page has the whole tree, so nothing is loaded before its entry opens; see tree.tsx.
    return `<media-player><video src="${escape(based(raw))}" aria-label="${escape(alt)}"${size} controls playsinline preload="none"></video></media-player>`;
  }
  if (AUDIO.test(raw)) {
    return `<media-player><audio src="${escape(based(raw))}" aria-label="${escape(alt)}" controls preload="none"></audio></media-player>`;
  }
  return `<img src="${escape(based(raw))}" alt="${escape(alt)}"${size} loading="lazy">`;
}

/**
 * Texts are escaped and links are limited to safe kinds, so that
 * nobody who can write a draft can run code in an editor's browser.
 */
export function createRenderer(resolve: Resolve, isPublic = false) {
  /** Visitors don't learn the address, which can be that of something hidden. */
  const broken = (href: string, text: string) =>
    `<span class="broken" title="${isPublic ? "This" : escape(readable(href))} is missing or hidden">${text}</span>`;
  const address = (href: string) => {
    if (EXTERNAL.test(href)) return href;
    const [, path, hash] = /^([^#]*)(.*)$/s.exec(href) as RegExpExecArray;
    const target = resolve(path, "link");
    return target && based(target.url) + hash;
  };
  const image = ({ src, alt }: Block) => {
    const [href, text] = [String(src ?? ""), String(alt ?? "")];
    if (/^https:/i.test(href)) return `<img src="${escape(href)}" alt="${escape(text)}" loading="lazy">`;
    const target = resolve(href, "embed");
    if (!target) return broken(href, escape(text || (isPublic ? "missing" : readable(href))));
    if (PAGE.test(target.raw)) {
      const name = decodeURIComponent(nameOf(target.raw));
      return `${renderPage(target, text || name, href)}<a class="live" href="${escape(based(target.raw))}">${escape(name)}</a>`;
    }
    // A link around a player would get in the way of its controls.
    if (VIDEO.test(target.raw) || AUDIO.test(target.raw)) return renderMedia(target, text);
    return `<a href="${escape(based(target.raw))}">${renderMedia(target, text)}</a>`;
  };
  const table = ({ rows, headerRows }: Block): string => {
    const cells = (row: Block, tag: string) => (row.cells as Block[]).map(({ value }) => `<${tag}>${render(value as Block[], true)}</${tag}>`).join("");
    return `<table><tbody>${(rows as Block[]).map((row, at) => `<tr>${cells(row, at < Number(headerRows ?? 0) ? "th" : "td")}</tr>`).join("")}</tbody></table>`;
  };
  const render = (content: Block[], isInline = false): string =>
    toHTML(content as Parameters<typeof toHTML>[0], {
      onMissingComponent: false,
      components: {
        ...(isInline ? { block: ({ children }) => children ?? "" } : {}),
        types: {
          image: ({ value, isInline }) => (isInline ? image(value) : `<p>${image(value)}</p>`),
          code: ({ value }) => `<pre><code>${escape(String(value.code ?? ""))}</code></pre>`,
          "horizontal-rule": () => "<hr>",
          table: ({ value }) => table(value),
        },
        marks: {
          "strike-through": ({ children }) => `<del>${children}</del>`,
          link: ({ children, value }) => {
            const { href = "", title } = (value ?? {}) as Mark;
            const url = address(href);
            return url ? `<a href="${escape(url)}"${title ? ` title="${escape(title)}"` : ""}>${children}</a>` : broken(href, children);
          },
        },
        listItem: ({ children, value }) =>
          `<li>${value.listItem === "task" ? `<input type="checkbox" disabled${(value as Block).checked ? " checked" : ""}> ` : ""}${children}</li>`,
        list: ({ children, value }) => (value.listItem === "number" ? `<ol>${children}</ol>` : `<ul>${children}</ul>`),
      },
    });
  /** One damaged text must not take the whole tree with it. */
  const safely = (content: Block[], isInline: boolean) => {
    try {
      return render(content, isInline);
    } catch (error) {
      console.error(error);
      return `<span class="broken">This text is damaged and can't be shown.</span>`;
    }
  };
  return {
    text: (content: Block[]) => safely(content, false),
    /** One line, for attributes. */
    line: (value: Block) => safely([value], true),
  };
}

const SHORTEST = 40;

/** Without runs of symbols, as in drawings. */
const legible = (text: string) => text.replace(/(?<!\S)[^\p{L}\p{N}\s]+(?!\S)\s*/gu, "");

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The parts of a note that search can find: one for its title and summary, then
 * its paragraphs and list items. The page finds them again by their text.
 * Fragments say too little on their own and would match almost anything.
 */
export function passagesOf({ title, attributes, content }: { title: string } & Document) {
  const [summary] = attributes.filter(([name]) => name === "summary").map(([, value]) => textOf(value));
  const texts = content.filter(({ _type, style }) => _type === "block" && !/^h\d$/.test(style ?? "")).map((block) => tidy(textOf(block)));
  return [
    ...(summary ? [{ text: "", content: `${title}. ${summary}` }] : []),
    ...texts.filter((text) => legible(text).length >= SHORTEST).map((text) => ({ text, content: `${title}. ${legible(text)}` })),
  ];
}
