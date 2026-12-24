// What an app can do with the site. Entries are named by their address, as in links.
import { z } from "zod";
import type { Person } from "../auth/roles.ts";
import * as content from "../content/changes.ts";
import { type Attribute, type Document, type Text, textOf, toBlock } from "../content/document.ts";
import { fromMarkdown, lineFromMarkdown, toMarkdown } from "../content/markdown.ts";
import { canonical, isPlain } from "../content/paths.ts";
import { type EditorNode, loadSite } from "../content/tree.ts";
import { Problem } from "../db/problem.ts";
import type { Platform } from "../platform/types.ts";
import { search } from "../search/index.ts";

type Tool<S extends z.ZodType = z.ZodType> = {
  name: string;
  title: string;
  description: string;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: false };
  input: S;
  /** Answers with one or more texts. */
  run: (values: z.output<S>) => Promise<string[]>;
};
/** Lets every tool have the types of its own input. */
const tool = <S extends z.ZodType>(made: Tool<S>) => made as unknown as Tool;

const MOST_RESULTS = 20;
const AROUND = 80;

const reads = { readOnlyHint: true, openWorldHint: false } as const;
const adds = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const changes = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const address = z.string().describe('Address of the entry, like "/notes/example/". "/" is the top of the site.');
const attributes = z
  .record(z.string(), z.string())
  .describe('Values by name, each one line of Markdown, like {"summary": "What it is about", "date": "2026-01-31"}. An empty value removes the attribute.');

const statusOf = ({ published, edited }: EditorNode["state"]) => (published ? (edited ? "published, with changes that are not" : "published") : "draft");

const markdownOf = (text: Text) => (typeof text === "string" ? text : toMarkdown(text.content));

/** A note without a heading would have no title. */
function documentFrom(name: string, markdown: string, values: Record<string, string>): { text: Document; lost: string[] } {
  const { content: blocks, lost } = fromMarkdown(markdown);
  const titled = blocks.some(({ style }) => style === "h1") ? blocks : [toBlock(name, "h1"), ...blocks];
  const lines = Object.entries(values).map(([key, value]): Attribute => [key.trim(), lineFromMarkdown(value)]);
  return { text: { attributes: lines.filter(([, value]) => textOf(value).trim()), content: titled }, lost };
}

export function createTools(platform: Platform, person: Person, origin: string): Tool[] {
  const { db } = platform;
  /** In the history it is clear who wrote something. What a person was writing is also kept there when an app replaces it. */
  const app: Person = { ...person, name: `${person.name} (Claude)` };
  /** For what has no draft and would show at once: only entries that visitors can't see. */
  const drafter: Person = { ...app, role: "writer" };

  const readAll = async () => {
    const { root, nodes } = await loadSite(db, "drafts");
    return [root, ...nodes].filter((node): node is EditorNode => node.state !== undefined);
  };
  async function find(at: string) {
    const { pathname } = URL.canParse(at, origin) ? new URL(at, origin) : { pathname: at };
    const wanted = canonical(pathname);
    const all = await readAll();
    const found = all.find(({ url, raw }) => url === wanted || raw === wanted) ?? all.find(({ url }) => url === `${wanted}/`);
    if (!found) throw new Problem(`There is nothing at ${at}. Use list_entries to see what there is.`);
    return found;
  }
  async function findText(at: string) {
    const node = await find(at);
    if (node.state.text === null) throw new Problem(`${node.url} is a file, not a text.`);
    return { node, text: node.state.text };
  }
  async function mustBeDraft(node: EditorNode) {
    const inside = (await readAll()).filter(({ path }) => path === node.path || (node.kind === "folder" && path.startsWith(node.path)));
    const shown = inside.find(({ state }) => state.published);
    if (shown) throw new Problem(`Visitors can see ${shown.url}, and this would change that at once. A person has to do it on the site.`);
  }
  const about = ({ url, raw, kind, title, summary, state }: EditorNode) => ({
    // Files are shown and linked by the address of the original.
    address: kind === "folder" || kind === "note" ? url : (raw ?? url),
    kind,
    title,
    summary: summary || undefined,
    status: statusOf(state),
  });
  const saved = (at: string, lost: string[] = []) => [`Saved as a draft at ${origin}${at} which people see there in edit mode.`, ...lost];

  async function writeText(node: EditorNode, text: Text, markdown: string, edits: number) {
    const { content: blocks, lost } = typeof text === "string" ? { content: [], lost: [] } : fromMarkdown(markdown, text.content);
    const result = await content.saveBody(platform, app, { id: node.id, edits, body: typeof text === "string" ? markdown : blocks, keep: false });
    if (!result.saved) throw new Problem(`${result.draftBy} changed this text in the meantime, so nothing was saved. Read it again first.`);
    return saved(node.url, lost);
  }

  return [
    tool({
      name: "list_entries",
      title: "List entries",
      description: "Lists folders, notes and files with their addresses, titles and whether visitors can see them.",
      annotations: reads,
      input: z.object({ folder: address.optional().describe("Only what is in this folder, at any depth. Leave it out for the whole site.") }),
      run: async ({ folder }) => {
        const top = folder === undefined ? null : await find(folder);
        if (top && top.kind !== "folder") throw new Problem(`${top.url} is not a folder.`);
        const all = (await readAll()).filter(({ path }) => !top || path.startsWith(top.path));
        return [all.map((node) => JSON.stringify(about(node))).join("\n")];
      },
    }),
    tool({
      name: "search_entries",
      title: "Search",
      description: "Finds entries that contain the words, drafts included, and published ones that are about the same thing.",
      annotations: reads,
      input: z.object({ query: z.string().min(2).max(200) }),
      run: async ({ query }) => {
        const all = await readAll();
        const words = query.toLowerCase();
        const exact = all.flatMap((node) => {
          const text = [node.title, node.summary, node.state.text === null ? "" : markdownOf(node.state.text)].join("\n");
          const at = text.toLowerCase().indexOf(words);
          return at < 0 ? [] : [{ ...about(node), found: text.slice(Math.max(0, at - AROUND), at + words.length + AROUND) }];
        });
        const similar = await search(platform, query).catch((error) => {
          console.error(error);
          return [];
        });
        const others = similar.flatMap(({ url, text }) => {
          const node = all.find((each) => each.url === url);
          return node && !exact.some((each) => each.address === about(node).address) ? [{ ...about(node), found: text }] : [];
        });
        const results = [...exact, ...others].slice(0, MOST_RESULTS);
        return [results.length ? results.map((each) => JSON.stringify(each)).join("\n") : "Nothing found."];
      },
    }),
    tool({
      name: "read_entry",
      title: "Read an entry",
      description: "Answers with the attributes of a note or folder, and then its text as Markdown. That is the draft, if there is one.",
      annotations: reads,
      input: z.object({ address }),
      run: async ({ address }) => {
        const { node, text } = await findText(address);
        const values = typeof text === "string" ? {} : Object.fromEntries(text.attributes.map(([name, value]) => [name, toMarkdown([value])]));
        return [JSON.stringify({ ...about(node), summary: undefined, edits: node.state.edits, attributes: values }), markdownOf(text)];
      },
    }),
    tool({
      name: "create_entry",
      title: "Create a note or folder",
      description: "Creates a note or a folder as a draft.",
      annotations: adds,
      input: z.object({
        folder: address.describe('Address of the folder to put it in. "/" is the top of the site.'),
        name: z.string().describe('Its name in the tree and in its address, like "my-note". Without an extension or slash.'),
        kind: z.enum(["note", "folder"]),
        markdown: z.string().default("").describe("Its text, with the title as the first heading."),
        attributes: attributes.default({}),
      }),
      run: async ({ folder, name, kind, markdown, attributes }) => {
        const parent = await find(folder);
        if (parent.kind !== "folder") throw new Problem(`${parent.url} is not a folder.`);
        const isWords = kind === "note" && isPlain(name);
        const { text, lost } = isWords ? { text: markdown, lost: [] } : documentFrom(name, markdown, attributes);
        const { url } = await content.create(platform, app, { folder: parent.id, name, kind, text });
        return saved(url, lost);
      },
    }),
    tool({
      name: "edit_text",
      title: "Change a part of a text",
      description: "Replaces one passage in the Markdown of a note or folder. Use this for small changes. What visitors see stays the same until a person publishes it.",
      annotations: changes,
      input: z.object({
        address,
        old: z.string().min(1).describe("The passage as read_entry shows it. It must be in the text exactly once."),
        new: z.string().describe("What to put in its place."),
      }),
      run: async ({ address, old, new: next }) => {
        const { node, text } = await findText(address);
        const parts = markdownOf(text).split(old);
        if (parts.length !== 2) throw new Problem(parts.length < 2 ? "This passage is not in the text. Read it again first." : "This passage is there more than once. Take more of what is around it.");
        return writeText(node, text, parts.join(next), node.state.edits);
      },
    }),
    tool({
      name: "write_text",
      title: "Replace a text",
      description: "Replaces the whole text of a note or folder. Attributes stay. What visitors see stays the same until a person publishes it.",
      annotations: changes,
      input: z.object({
        address,
        edits: z.number().int().describe("The number from read_entry, so that nobody else's changes are lost."),
        markdown: z.string(),
      }),
      run: async ({ address, edits, markdown }) => {
        const { node, text } = await findText(address);
        return writeText(node, text, markdown, edits);
      },
    }),
    tool({
      name: "set_attributes",
      title: "Set attributes",
      description: "Adds, changes or removes attributes of a note or folder. Others stay. What visitors see stays the same until a person publishes it.",
      annotations: changes,
      input: z.object({ address, attributes }),
      run: async ({ address, attributes }) => {
        const { node } = await findText(address);
        for (const [name, value] of Object.entries(attributes)) {
          await content.setAttribute(platform, app, { id: node.id, name, value: lineFromMarkdown(value) });
        }
        return saved(node.url);
      },
    }),
    tool({
      name: "move_entry",
      title: "Move or rename a draft",
      description: "Moves an entry to another folder, gives it another name, or both. Only works for what visitors can't see.",
      annotations: changes,
      input: z.object({ address, folder: address.optional().describe("Address of the folder to move it to."), name: z.string().optional().describe("The new name.") }),
      run: async ({ address, folder, name }) => {
        const node = await find(address);
        await mustBeDraft(node);
        let { url } = node;
        if (folder !== undefined) {
          const parent = await find(folder);
          if (parent.kind !== "folder") throw new Problem(`${parent.url} is not a folder.`);
          ({ url } = await content.move(platform, drafter, node.id, parent.id));
        }
        if (name !== undefined) ({ url } = await content.rename(platform, drafter, node.id, name));
        return [`It is now at ${origin}${url}`];
      },
    }),
    tool({
      name: "delete_entry",
      title: "Delete a draft",
      description: "Moves an entry and everything in it to the trash, where editors can restore it. Only works for what visitors can't see.",
      annotations: changes,
      input: z.object({ address }),
      run: async ({ address }) => {
        const node = await find(address);
        await mustBeDraft(node);
        await content.remove(platform, drafter, node.id);
        return [`${node.url} is in the trash now.`];
      },
    }),
  ];
}
