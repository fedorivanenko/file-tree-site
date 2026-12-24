// Short ways to write Portable Text in tests.
import { type Attribute, type Block, type Span, toBlock, writeDocument } from "../src/content/document.ts";

type Part = string | { text: string; marks?: string[]; href?: string } | Block;
let count = 0;
const key = () => `t${count++}`;

export const image = (src: string, alt = ""): Block => ({ _type: "image", _key: key(), src, alt });
export const link = (text: string, href: string) => ({ text, href });

export function block(parts: Part | Part[], fields: Partial<Block> = {}): Block {
  const markDefs: Block["markDefs"] = [];
  const children = [parts].flat().map((part): Span | Block => {
    if (typeof part !== "string" && "_type" in part) return part as Block;
    const { text, marks = [], href } = (typeof part === "string" ? { text: part } : part) as { text: string; marks?: string[]; href?: string };
    if (href !== undefined) markDefs.push({ _type: "link", _key: key(), href });
    return { _type: "span", _key: key(), text, marks: [...marks, ...(href === undefined ? [] : [markDefs[markDefs.length - 1]._key])] };
  });
  return { _type: "block", _key: key(), style: "normal", children, markDefs, ...fields };
}

/** What the database has for a text with these blocks. Strings are paragraphs. */
export const text = (content: string | Block | (string | Block)[], attributes: Record<string, string | Block> = {}) =>
  writeDocument({
    attributes: Object.entries(attributes).map(([name, value]): Attribute => [name, typeof value === "string" ? toBlock(value) : value]),
    content: [content].flat().map((each) => (typeof each === "string" ? block(each) : each)),
  });
