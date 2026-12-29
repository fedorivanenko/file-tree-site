// Local libSQL benchmark. Keep seed work outside the timed operations.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { saveDraft } from "../src/content/changes.ts";
import { loadDraft, withPatch } from "../src/content/site-diff.ts";
import { writeDocument } from "../src/content/document.ts";
import { newEntry, write } from "../src/content/store.ts";
import { loadSite } from "../src/content/tree.ts";
import { entry } from "../src/db/schema.ts";
import { createPlatform, person } from "./setup.ts";
import { text } from "./text.ts";

const median = (times: number[]) => Number(times.sort((a, b) => a - b)[Math.floor(times.length / 2)].toFixed(2));

async function measure(notes: number) {
  const { platform, directory } = await createPlatform();
  const { db } = platform;
  try {
    const body = "A short paragraph about a garden with a pond and fruit trees. ".repeat(8);
    const rows = Array.from({ length: notes }, (_, index) => ({
      ...newEntry("owner", "note-" + index, writeDocument(text(body + index))),
      published: true,
    }));
    for (let i = 0; i < notes; i += 50) await write(db, [db.insert(entry).values(rows.slice(i, i + 50))]);
    const start = performance.now();
    const site = await loadSite(db, "public");
    const cold = performance.now() - start;
    assert.equal(site.nodes.length, notes);
    const reads = [],
      edits = [];
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      await loadSite(db, "public");
      reads.push(performance.now() - start);
    }
    await loadDraft(db);
    for (let i = 0; i < 5; i++) {
      const input = { id: rows[0].id, edits: i, text: text(body + "edit " + i) };
      const start = performance.now();
      const { patch } = await withPatch(db, () => saveDraft(platform, person("owner"), input));
      edits.push(performance.now() - start);
      assert.equal(patch.changed.length, 1);
    }
    return {
      notes,
      coldMs: Number(cold.toFixed(2)),
      cachedMs: median(reads),
      editMs: median(edits),
      publicKiB: Math.round(Buffer.byteLength(JSON.stringify(site)) / 1024),
    };
  } finally {
    await rm(directory, { recursive: true });
  }
}

const results = [];
for (const size of [100, 500, 2000]) results.push(await measure(size));
console.table(results);

for (const row of results) {
  assert.ok(row.publicKiB < row.notes, "Public tree exceeds 1 KiB per synthetic note");
  assert.ok(row.editMs < 100 + row.notes * 0.2, "Draft save exceeded its budget");
  assert.ok(row.coldMs < 100 + row.notes * 0.2, "Cold render exceeded its budget");
}
