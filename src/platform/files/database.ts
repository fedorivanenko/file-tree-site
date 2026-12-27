import { eq, inArray } from "drizzle-orm";
import { blob } from "../../db/schema.ts";
import type { Db, Files } from "../types.ts";

/** Keeps small files in the database, for sites without file storage. */
export const createDatabaseFiles = (db: Db): Files => ({
  // D1 allows 2 MB in a row, and base64 needs a third more than the file.
  largest: 1_000_000,
  part: 1_000_000,
  async get(key, range) {
    const [row] = await db.select().from(blob).where(eq(blob.key, key));
    if (!row) return null;
    const bytes = Uint8Array.from(atob(row.data), (char) => char.charCodeAt(0));
    return new Response(range ? bytes.subarray(range.first, range.last + 1) : bytes).body;
  },
  async put(key, content) {
    const bytes = new Uint8Array(content);
    let text = "";
    for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    const data = btoa(text);
    // A piece of an upload can be sent again.
    await db.insert(blob).values({ key, data }).onConflictDoUpdate({ target: blob.key, set: { data } });
  },
  async delete(keys) {
    // D1 allows 100 values in a query.
    for (let at = 0; at < keys.length; at += 90) await db.delete(blob).where(inArray(blob.key, keys.slice(at, at + 90)));
  },
});
