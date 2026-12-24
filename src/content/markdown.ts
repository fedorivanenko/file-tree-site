// Texts as Markdown, for apps that read and write them. The database keeps blocks;
// Markdown only exists on the way in and out.
import { applyMarkdownEdit, markdownToPortableText, portableTextToMarkdown } from "@portabletext/markdown";
import { compileSchema } from "@portabletext/schema";
import { type Block, toBlock } from "./document.ts";
import { definition, lineDefinition } from "./schema.ts";

const schema = compileSchema(definition);
const lineSchema = compileSchema(lineDefinition);

type Blocks = Parameters<typeof portableTextToMarkdown>[0];

export const toMarkdown = (content: Block[]) => portableTextToMarkdown(content as unknown as Blocks, { schema });

/**
 * What a text becomes when its Markdown is changed to this. Blocks that say the same
 * as before stay exactly as they are. `lost` says what the site has no blocks for.
 */
export function fromMarkdown(markdown: string, before: Block[] = []) {
  const lost: string[] = [];
  const content = applyMarkdownEdit(before as unknown as Parameters<typeof applyMarkdownEdit>[0], markdown, {
    schema,
    deserialize: { onDegradation: ({ message }) => void lost.push(message) },
  });
  return { content: content as unknown as Block[], lost };
}

/** The value of an attribute, which is one line. What would be more than that is taken as plain words. */
export function lineFromMarkdown(markdown: string): Block {
  const text = markdown.replace(/\s+/g, " ").trim();
  let isWhole = true;
  const blocks = markdownToPortableText(text, { schema: lineSchema, onDegradation: () => void (isWhole = false) }) as unknown as Block[];
  return isWhole && blocks.length === 1 && blocks[0]._type === "block" ? blocks[0] : toBlock(text);
}
