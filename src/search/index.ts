// Search by meaning. Exact words are found by the page itself; see ui/search.ts.
import { and, eq, sql } from "drizzle-orm";
import type { Embedder, Platform } from "../platform/types.ts";
import { entry, passage } from "../db/schema.ts";
import { isLive } from "../content/store.ts";
import { type Entry, loadSite, passagesOfEntry } from "../content/tree.ts";

const BATCH = 50;
const MOST = 5;

/** Scaled to length 1, so that a dot product is the cosine similarity. */
function normalize(vector: ArrayLike<number>) {
  const length = Math.hypot(...Array.from(vector)) || 1;
  return Float32Array.from(vector, (value) => value / length);
}

function encode(vector: Float32Array) {
  let text = "";
  for (const byte of new Uint8Array(vector.buffer)) text += String.fromCharCode(byte);
  return btoa(text);
}

const decode = (text: string) => new Float32Array(Uint8Array.from(atob(text), (char) => char.charCodeAt(0)).buffer);

async function indexEntry({ db }: Platform, embedder: Embedder, item: Entry) {
  const parts = passagesOfEntry(item);
  const vectors: number[][] = [];
  for (let start = 0; start < parts.length; start += BATCH) {
    vectors.push(...(await embedder.documents(parts.slice(start, start + BATCH).map(({ content }) => content))));
  }
  if (vectors.length !== parts.length) throw new Error(`Expected ${parts.length} vectors, got ${vectors.length}`);
  const rows = parts.map(({ text }, at) => ({ text, vector: encode(normalize(vectors[at])) }));
  await db.batch([
    db.delete(passage).where(eq(passage.entryId, item.id)),
    // One statement, however many passages there are. The columns are in the order of the table.
    db.insert(passage).select(sql`select ${item.id}, key, ${embedder.model}, value ->> 'text', value ->> 'vector' from json_each(${JSON.stringify(rows)})`),
    // Not marked as done if the note was saved again while the model was working.
    db
      .update(entry)
      .set({ indexed: item.version })
      .where(and(eq(entry.id, item.id), eq(entry.version, item.version))),
  ]);
}

/** Brings the index up to date with whatever was saved since. Returns how many notes it read. */
export async function updateIndex(platform: Platform, most = 10) {
  const { embedder, db } = platform;
  if (!embedder) return 0;
  const stale = await db
    .select()
    .from(entry)
    .where(sql`${isLive} and ${entry.kind} in ('folder', 'note') and ${entry.path} != '' and (${entry.indexed} != ${entry.version}
      or exists (select 1 from ${passage} where ${passage.entryId} = ${entry.id} and ${passage.model} != ${embedder.model}))`)
    .limit(most);
  for (const item of stale) await indexEntry(platform, embedder, item);
  return stale.length;
}

/** The best passage of each entry that visitors can see, best first. */
export async function search(platform: Platform, text: string) {
  const { db, embedder } = platform;
  if (!embedder) return [];
  const [{ nodes }, vector, passages] = await Promise.all([
    loadSite(db, "public"),
    embedder.query(text).then(normalize),
    db.select().from(passage).where(eq(passage.model, embedder.model)),
  ]);
  // Catches up with saves whose indexing failed.
  platform.after(updateIndex(platform));
  const urls = new Map(nodes.map(({ id, url }) => [id, url]));
  const best = new Map<string, { url: string; text: string; score: number }>();
  for (const { entryId, text, vector: stored } of passages) {
    const url = urls.get(entryId);
    if (!url) continue;
    const other = decode(stored);
    let score = 0;
    for (let at = 0; at < other.length; at++) score += other[at] * vector[at];
    if (score > (best.get(url)?.score ?? -1)) best.set(url, { url, text, score });
  }
  const sorted = [...best.values()].sort((a, b) => b.score - a.score);
  const cutoff = Math.max(embedder.least, (sorted[0]?.score ?? 0) - embedder.spread);
  return sorted.filter(({ score }) => score >= cutoff).slice(0, MOST);
}
