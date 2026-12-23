import { parseDocument, stringify } from "yaml";
import { Problem } from "../db/problem.ts";

/** `summary` and `date` are used by listings; any other key is shown as written. */
export type Meta = Record<string, string>;

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function split(source: string) {
  const match = FRONT_MATTER.exec(source);
  if (!match) return { fields: {} as Record<string, unknown>, body: source };
  const document = parseDocument(match[1]);
  if (document.errors.length) throw new Problem(`The metadata is not valid: ${document.errors[0].message.split("\n")[0]}`);
  const fields = document.toJS() ?? {};
  if (typeof fields !== "object" || Array.isArray(fields)) throw new Problem("Write metadata as lines of name: value");
  return { fields: fields as Record<string, unknown>, body: source.slice(match[0].length) };
}

/** Reads the metadata between the --- lines and the text below it. */
export function readSource(source: string): { meta: Meta; body: string } {
  const { fields, body } = split(source);
  const meta: Meta = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === "published") throw new Problem("Remove published from the metadata. Use [publish] or [hide] instead.");
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Problem(`Metadata "${key}" must be text. Put it in quotes.`);
    }
    meta[key] = String(value);
  }
  if (meta.date && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(meta.date)) {
    throw new Problem("Write the date as YYYY-MM-DD, YYYY-MM or YYYY.");
  }
  return { meta, body };
}

/** In files, `published: false` is part of the metadata. In the database it has its own column. */
export function fromFile(text: string) {
  const { fields, body } = split(text);
  const { published = true, ...rest } = fields;
  if (typeof published !== "boolean") throw new Problem("published must be true or false");
  if (!("published" in fields)) return { source: text, published };
  return { source: Object.keys(rest).length ? `---\n${stringify(rest, { lineWidth: 0 })}---\n${body}` : body, published };
}

export function toFile(source: string, published: boolean) {
  if (published) return source;
  const match = FRONT_MATTER.exec(source);
  return match
    ? source.replace(/^---\r?\n/, "---\npublished: false\n")
    : `---\npublished: false\n---\n${source}`;
}
