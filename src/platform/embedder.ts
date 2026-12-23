import type { Embedder } from "./types.ts";

const MODEL = "@cf/qwen/qwen3-embedding-0.6b";

/** Search by meaning with Workers AI, from inside a Worker or over the internet. */
export function createEmbedder(run: (model: string, input: object) => Promise<{ data: number[][] }>): Embedder {
  return {
    model: MODEL,
    // Measured for this model: related notes score above `least`, most unrelated ones below.
    least: 0.25,
    spread: 0.06,
    documents: async (documents) => (await run(MODEL, { documents })).data,
    query: async (query) => (await run(MODEL, { queries: [query] })).data[0],
  };
}
