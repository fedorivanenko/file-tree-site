import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import * as content from "../src/content/changes.ts";
import { search, updateIndex } from "../src/search/index.ts";
import { addFile } from "../src/content/uploads.ts";
import { exportTo, importFrom } from "../cli/transfer.ts";
import { loadSite, previewSite, renderFeed } from "../src/content/tree.ts";
import { createPlatform, person } from "./setup.ts";

const [owner, editor, writer] = [person("owner"), person("editor"), person("writer")];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const bytes = (data: Buffer) => new Uint8Array(data).buffer;
const problem = (pattern: RegExp) => ({ name: "Problem", message: pattern });

test("drafts stay hidden until an editor publishes them", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const paths = async (drafts: boolean) => (await loadSite(db, drafts)).nodes.map((node) => node.path);
  const folder = await content.create(platform, editor, "work/");
  const note = await content.create(platform, writer, "work/idea");
  assert.equal(note.path, "work/idea.md");
  assert.equal(note.url, "/work/idea/");
  assert.deepEqual(await paths(false), []);
  assert.deepEqual(await paths(true), ["work/", "work/idea.md"]);
  await assert.rejects(content.setPublished(platform, writer, note.id, true), problem(/can't publish/));
  await content.setPublished(platform, editor, note.id, true);
  assert.deepEqual(await paths(false), [], "its folder is still hidden");
  await content.setPublished(platform, editor, folder.id, true);
  assert.deepEqual(await paths(false), ["work/", "work/idea.md"]);
  const denied = problem(/only change drafts/);
  await assert.rejects(content.save(platform, writer, { id: note.id, version: 1, source: "x" }), denied);
  await assert.rejects(content.remove(platform, writer, note.id), denied);
  await assert.rejects(content.move(platform, writer, note.id, "work/other.md"), denied);
});

test("a preview is the visitors' site with the open texts in it", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  await content.create(platform, editor, "work/");
  const open = await content.create(platform, editor, "work/open.md");
  await content.create(platform, editor, "work/other.md");
  const show = async (texts: [string, string][]) => (await previewSite(db, new Map(texts))).nodes;
  assert.deepEqual(await show([]), (await loadSite(db, false)).nodes);
  const nodes = await show([[open.id, "**new** [other](other.md)"]]);
  assert.deepEqual(nodes.map(({ path }) => path), ["work/", "work/open.md"]);
  assert.match(nodes[1].html, /<strong>new<\/strong>/);
  assert.doesNotMatch(nodes[1].html, /href/, "visitors can't follow links to drafts");
  assert.doesNotMatch((await show([[open.id, "---\ndate: [\n---\n<script>x</script>"]]))[1].html, /<script/);
  assert.deepEqual((await loadSite(db, false)).nodes, [], "nothing was changed");
});

test("a save based on an old version writes nothing", async () => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, editor, "note.md");
  const save = (version: number, source: string) => content.save(platform, editor, { id, version, source });
  assert.deepEqual(await save(1, "first"), { saved: true, version: 2 });
  assert.deepEqual(await save(1, "second"), { saved: false, source: "first", version: 2, updatedBy: "editor" });
  const both = await Promise.all([save(2, "left"), save(2, "right")]);
  assert.equal(both.filter(({ saved }) => saved).length, 1, "two saves at the same moment");
  assert.deepEqual((await content.history(platform, id)).map(({ version }) => version), [3, 2, 1]);
  assert.equal(await content.readVersion(platform, id, 2), "first");
});

test("names and metadata are checked", async () => {
  const { platform } = await createPlatform();
  const create = (path: string) => content.create(platform, editor, path);
  for (const bad of ["../x.md", ".hidden.md", "a/../b.md", "a?b.md", "/x.md", "x /", ""]) {
    await assert.rejects(create(bad), { name: "Problem" }, bad);
  }
  await assert.rejects(create("api/"), problem(/used by the site/));
  await assert.rejects(create("Login.md"), problem(/used by the site/));
  await assert.rejects(create("missing/x.md"), problem(/no folder/));
  const { id } = await create("a.md");
  await assert.rejects(create("a.txt"), problem(/already taken/));
  await assert.rejects(create("a/"), problem(/already taken/));
  const save = (source: string) => content.save(platform, editor, { id, version: 1, source });
  await assert.rejects(save("---\ndate: tomorrow\n---\n"), problem(/YYYY/));
  await assert.rejects(save("---\nlist: [1, 2]\n---\n"), problem(/must be text/));
  await assert.rejects(save("---\na: b: c\n---\n"), problem(/not valid/));
  await assert.rejects(save("---\npublished: true\n---\n"), problem(/\[publish\]/));
});

test("folders move, go to the trash and come back with their contents", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const paths = async () => (await loadSite(db, true)).nodes.map((node) => `${node.path} ${node.url}`);
  const a = await content.create(platform, editor, "a/");
  await content.create(platform, editor, "a/b/");
  const c = await content.create(platform, editor, "a/b/c.md");
  await content.create(platform, editor, "ab.md");
  assert.equal(await content.move(platform, editor, a.id, "z/"), "/z/");
  assert.deepEqual(await paths(), ["z/ /z/", "z/b/ /z/b/", "z/b/c.md /z/b/c/", "ab.md /ab/"]);
  await assert.rejects(content.move(platform, editor, a.id, "z/b/z/"), problem(/into itself/));
  await assert.rejects(content.move(platform, editor, a.id, "ab/"), problem(/already taken/));
  await assert.rejects(content.move(platform, editor, c.id, "c.txt/"), problem(/extension/));
  await content.remove(platform, editor, a.id);
  assert.deepEqual(await paths(), ["ab.md /ab/"]);
  assert.deepEqual((await content.trash(platform)).map(({ path }) => path), ["z/"]);
  await content.restore(platform, editor, a.id);
  assert.equal((await paths()).length, 4);
  await content.remove(platform, editor, a.id);
  await assert.rejects(content.emptyTrash(platform, editor), problem(/Only owners/));
  await content.emptyTrash(platform, owner);
  assert.deepEqual(await content.trash(platform), []);
  assert.deepEqual(await content.history(platform, c.id), []);
});

test("nothing in a note can run code", async () => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, writer, "note.md");
  await content.save(platform, writer, {
    id,
    version: 1,
    source: `---\nx: "[m](javascript:alert(1)) <img src=x onerror=alert(1)>"\n---\n# T\n\n<script>alert(1)</script>\n\na <b onclick="x">b</b>\n\n[a](javascript:alert(1)) [b](JaVaScRiPt:alert(1)) [c](data:text/html,x) [d](//evil.example) [e](java&#115;cript:alert(1))\n\n![i](javascript:x) ![j](https://ok.example/"onerror="x)\n\n<https://ok.example> [ok](https://ok.example "a\\"b")`,
  });
  const [{ html, metadata }] = (await loadSite(platform.db, true)).nodes;
  const all = html + metadata.map(([, value]) => value).join();
  assert.doesNotMatch(all, /<(script|b|img src="?x)\b/i);
  assert.doesNotMatch(all, /href="(?!https:\/\/ok\.example)/i);
  assert.doesNotMatch(all, /<[^>]* on\w+=/i);
});

test("links and images are found next to the note", async () => {
  const { platform } = await createPlatform();
  await content.create(platform, editor, "a/");
  await content.create(platform, editor, "b.md");
  const { id } = await content.create(platform, editor, "a/note.md");
  assert.equal(await addFile(platform, writer, { folder: "a/", name: "dot one.png", type: "image/png" }, bytes(PNG)), "/a/dot%20one/");
  await content.save(platform, editor, { id, version: 1, source: "![Dot](<dot one.png>) [b](../b.md#x) [gone](gone.md)" });
  const node = (await loadSite(platform.db, true)).nodes.find(({ path }) => path === "a/note.md");
  assert.match(node?.html ?? "", /<a href="\/a\/dot%20one\/"><img src="\/a\/dot%20one.png" alt="Dot" width="1" height="1"/);
  assert.match(node?.html ?? "", /<a href="\/b\/#x">/);
  assert.match(node?.html ?? "", /class="broken"/);
  await assert.rejects(addFile(platform, editor, { folder: "a/", name: "x.png", type: "image/png" }, bytes(Buffer.from("no"))), problem(/not an image/));
});

test("search by meaning follows edits and never shows drafts", async () => {
  const { platform, settled } = await createPlatform();
  const add = async (path: string, text: string) => {
    const { id } = await content.create(platform, editor, path);
    await content.save(platform, editor, { id, version: 1, source: `# Title\n\n${text}` });
    return id;
  };
  const songs = await add("one.md", "A long enough paragraph about how a song is made here.");
  await add("two.md", "A long enough paragraph about the database and its tables.");
  assert.equal(await updateIndex(platform), 2);
  assert.equal(await updateIndex(platform), 0);
  assert.deepEqual(await search(platform, "music"), []);
  await content.setPublished(platform, editor, songs, true);
  const [found] = await search(platform, "music");
  assert.equal(found.url, "/one/");
  assert.match(found.text, /^A long enough/);
  await content.save(platform, editor, { id: songs, version: 2, source: "Now a long enough paragraph about a garden instead of it." });
  await settled();
  await updateIndex(platform);
  assert.deepEqual(await search(platform, "music"), []);
  assert.equal((await search(platform, "plant")).length, 1);
});

test("an export can be imported again without changes", async () => {
  const { platform, directory } = await createPlatform();
  const source = path.join(directory, "in");
  const files: Record<string, string | Buffer> = {
    ".folder.md": "---\nsummary: All of it\n---\n# My site\n\nHello.\n",
    "log/.folder.md": "# Log\n",
    "log/2026-01-02-first.md": '---\ndate: "2026-01-02"\nsummary: First\n---\n# First\n',
    "log/2026-01-03-next.md": "# Next\n",
    "log/dot.png": PNG,
    "draft.md": "---\npublished: false\nsummary: Later\n---\n# Draft\n",
    "plain.txt": "---\nnot metadata\n",
  };
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(source, name)), { recursive: true });
    writeFileSync(path.join(source, name), data);
  }
  await assert.rejects(importFrom(platform, source, false), problem(/--replace/));
  assert.equal(await importFrom(platform, source, true), 6);
  const site = await loadSite(platform.db, false);
  assert.equal(site.name, "My site");
  assert.deepEqual(site.nodes.map(({ path }) => path), ["log/", "log/2026-01-03-next.md", "log/2026-01-02-first.md", "log/dot.png", "plain.txt", "feed.xml"]);
  assert.match(renderFeed(site, "https://x.example"), /<link>https:\/\/x\.example\/log\/2026-01-02-first\/<\/link>/);
  const target = path.join(directory, "out");
  await exportTo(platform, target);
  for (const [name, data] of Object.entries(files)) {
    assert.deepEqual(readFileSync(path.join(target, name)), Buffer.from(data), name);
  }
});
