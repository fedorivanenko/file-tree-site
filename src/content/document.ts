// What a note or folder consists of: attributes, and a text as Portable Text.
// The database and exported files both have it as JSON.
import { Problem } from "../db/problem.ts";

type Json = string | number | boolean | null | undefined | Json[] | { [field: string]: Json };
export type Span = { _type: "span"; _key: string; text: string; marks?: string[] };
export type Mark = { _type: string; _key: string; href?: string; title?: string };
/** A paragraph, heading or list item, or an object like an image; see schema.ts. */
export type Block = {
  _type: string;
  _key: string;
  style?: string;
  listItem?: string;
  level?: number;
  children?: (Span | Block)[];
  markDefs?: Mark[];
  [field: string]: Json;
};
/** `summary` and `date` are used by listings; any other name is shown as written. */
export type Attribute = [name: string, value: Block];
export type Document = { attributes: Attribute[]; content: Block[] };
/** What an entry says. A .txt file is only words; everything else is a document. */
export type Text = string | Document;
/** A text without its attributes, which are saved one by one. */
export type Body = string | Block[];
export const bodyOf = (text: Text): Body => (typeof text === "string" ? text : text.content);

const newKey = () => crypto.randomUUID().slice(0, 8);

/** Plain words as a block. */
export const toBlock = (text: string, style = "normal"): Block => ({
  _type: "block",
  _key: newKey(),
  style,
  markDefs: [],
  children: [{ _type: "span", _key: newKey(), text, marks: [] }],
});

/** Keys in a fixed order, so that equal documents are equal texts. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).filter(([, each]) => each !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, each]) => [key, sorted(each)]))
      : value;

export const writeDocument = ({ attributes, content }: Document) => JSON.stringify({ attributes: sorted(attributes), content: sorted(content) });

const isText = (value: unknown): value is string => typeof value === "string";

export function isBlock(value: unknown): value is Block {
  if (!value || typeof value !== "object") return false;
  const { _type, _key, children } = value as Block;
  if (!isText(_type) || !isText(_key)) return false;
  return _type !== "block" || (Array.isArray(children) && children.every((child) => child?._type !== "span" || isText(child.text)));
}

export function isDocument(value: unknown): value is Document {
  const { attributes, content } = (value ?? {}) as Partial<Document>;
  return (
    Array.isArray(attributes) &&
    attributes.every((each) => Array.isArray(each) && each.length === 2 && isText(each[0]) && isBlock(each[1])) &&
    Array.isArray(content) &&
    content.every(isBlock)
  );
}

/** Takes nothing but the two parts of a document from what may have more. */
export function toDocument(value: unknown): Document {
  if (!isDocument(value)) throw new Problem("This text can't be read.");
  return { attributes: value.attributes, content: value.content };
}

export function readDocument(source: string): Document {
  let read: unknown = null;
  try {
    read = JSON.parse(source);
  } catch {}
  return toDocument(read);
}

/** A folder shows its title in its row, so its text goes on after it. */
export const splitTitle = (content: Block[]) => {
  const at = content[0]?.style === "h1" ? 1 : 0;
  return { title: content.slice(0, at), rest: content.slice(at) };
};

/** Checks what visitors are about to get. */
export function checkText(text: Text) {
  if (typeof text === "string") return;
  const { attributes } = text;
  for (const [at, [name, value]] of attributes.entries()) {
    if (!name.trim()) throw new Problem("Every attribute needs a name.");
    if (name === "published") throw new Problem("Use publish or hide instead of an attribute called published.");
    if (attributes.findIndex(([other]) => other === name) !== at) throw new Problem(`There are two attributes called ${name}.`);
    if (name === "date" && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(textOf(value))) throw new Problem("Write the date as YYYY-MM-DD, YYYY-MM or YYYY.");
  }
}

/** The plain words of a block, as the page shows them. */
export const textOf = ({ children, code }: Block): string =>
  children ? children.map((child) => (child._type === "span" ? (child as Span).text : "")).join("") : String(code ?? "");

/** Whether there is nothing to see in it. */
export const isBlank = ({ children }: Block) =>
  children !== undefined && children.every((child) => child._type === "span" && !(child as Span).text.trim());
