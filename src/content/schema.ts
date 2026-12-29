// What a text can consist of.
import { defineSchema } from "@portabletext/schema";

const string = (name: string) => ({ name, type: "string" }) as const;
const image = { name: "image", fields: [string("src"), string("alt"), string("title")] };
const cell = { type: "object", name: "cell", fields: [{ name: "value", type: "array", of: [{ type: "block" }, { type: "image" }] }] } as const;
const row = { type: "object", name: "row", fields: [{ name: "cells", type: "array", of: [cell] }] } as const;

const decorators = ["strong", "em", "code", "strike-through"].map((name) => ({ name }));
const annotations = [{ name: "link", fields: [string("href"), string("title")] }];

/** The value of an attribute is a single line. */
export const lineDefinition = defineSchema({ styles: [{ name: "normal" }], decorators, annotations, inlineObjects: [image] });

export const definition = defineSchema({
  block: { fields: [{ name: "checked", type: "boolean" }] },
  styles: ["normal", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"].map((name) => ({ name })),
  lists: ["bullet", "number", "task"].map((name) => ({ name })),
  decorators,
  annotations,
  blockObjects: [
    image,
    { name: "code", fields: [string("language"), string("code")] },
    { name: "horizontal-rule" },
    {
      name: "table",
      fields: [
        { name: "headerRows", type: "number" },
        { name: "alignment", type: "array" },
        { name: "rows", type: "array", of: [row] },
      ],
    },
  ],
  inlineObjects: [image],
});
