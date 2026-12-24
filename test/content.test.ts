import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { entry } from "../src/db/schema.ts";
import * as content from "../src/content/changes.ts";
import { search, updateIndex } from "../src/search/index.ts";
import { listMedia, removeMedium } from "../src/content/media.ts";
import { addFile } from "../src/content/uploads.ts";
import { exportTo, importFrom } from "../cli/transfer.ts";
import { findMoved, findOriginal, findRowless, loadSite, previewSite, renderFeed } from "../src/content/tree.ts";
import { type Block, toBlock } from "../src/content/document.ts";
import { baseOf, isFileAddress } from "../src/content/paths.ts";
import { createPlatform, person } from "./setup.ts";
import { block, image, link, text } from "./text.ts";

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
  assert.equal(note.path, "work/idea");
  assert.equal(note.url, "/work/idea/");
  assert.deepEqual(await paths(false), []);
  assert.deepEqual(await paths(true), ["work/", "work/idea"]);
  await assert.rejects(content.publish(platform, writer, note.id, 0), problem(/can't publish/));
  await content.publish(platform, editor, note.id, 0);
  assert.deepEqual(await paths(false), [], "its folder is still hidden");
  await content.publish(platform, editor, folder.id, 0);
  assert.deepEqual(await paths(false), ["work/", "work/idea"]);
  const denied = problem(/only change drafts/);
  await assert.rejects(content.saveDraft(platform, writer, { id: note.id, edits: 0, source: text("x") }), denied);
  await assert.rejects(content.remove(platform, writer, note.id), denied);
  await assert.rejects(content.move(platform, writer, note.id, "work/other"), denied);
});

test("a preview is the visitors' site with the drafts of what they can see", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const { id } = await content.create(platform, editor, "open");
  await content.create(platform, editor, "other");
  await content.publish(platform, editor, id, 0);
  await content.saveDraft(platform, editor, { id, edits: 0, source: text(block([{ text: "new", marks: ["strong"] }, link("other", "other")])) });
  const { nodes } = await previewSite(db);
  assert.deepEqual(nodes.map(({ path }) => path), ["open"]);
  assert.match(nodes[0].html, /<strong>new<\/strong>/);
  assert.doesNotMatch(nodes[0].html, /href/, "visitors can't follow links to drafts");
});

test("visitors get the published text until the draft is published", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const { id } = await content.create(platform, editor, "note");
  const save = (edits: number, source: string) => content.saveDraft(platform, editor, { id, edits, source: text(source) });
  const show = async (drafts: boolean) => (await loadSite(db, drafts)).nodes.map(({ html, edited }) => `${html.trim()} ${edited}`);
  assert.deepEqual(await save(0, "first"), { saved: true, edits: 1 });
  await content.publish(platform, editor, id, 1);
  assert.deepEqual(await show(false), ["<p>first</p> false"]);
  assert.deepEqual(await save(1, "second"), { saved: true, edits: 2 });
  assert.deepEqual(await show(false), ["<p>first</p> false"]);
  assert.deepEqual(await show(true), ["<p>second</p> true"]);
  assert.doesNotMatch(JSON.stringify(await loadSite(db, false)), /second|"edited":true|"edits":[1-9]/);
  assert.match((await previewSite(db)).nodes[0].html, /second/);
  await assert.rejects(content.publish(platform, editor, id, 1), problem(/changed this/));
  assert.deepEqual(await show(false), ["<p>first</p> false"]);
  await content.discard(platform, editor, id, 2);
  assert.deepEqual(await show(true), ["<p>first</p> false"]);
  const history = await content.history(platform, id);
  assert.deepEqual(history.map(({ version, isDraft }) => [version, isDraft]), [[3, true], [2, false], [1, false]]);
  assert.equal(await content.readVersion(platform, id, 3), "<p>second</p>", "a discarded draft can be found again");
  await content.hide(platform, editor, id);
  assert.deepEqual(await show(false), []);
});

test("publishing says so when someone else was faster, also without a draft", async () => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, editor, "note");
  await assert.rejects(content.publish(platform, editor, id, 1), problem(/changed this/));
  assert.deepEqual((await loadSite(platform.db, false)).nodes, []);
  await content.publish(platform, editor, id, 0);
  assert.equal((await loadSite(platform.db, false)).nodes.length, 1);
});

test("digits after a dot belong to the name", () => {
  assert.deepEqual(["/v1.2", "/a/cat.png", "/a/", "/feed.xml"].map(isFileAddress), [false, true, false, true]);
  assert.deepEqual(["v1.2", "cat.png", "v1.2.txt"].map(baseOf), ["v1.2", "cat", "v1.2"]);
});

test("a draft based on an old one writes nothing, and replaced drafts are kept", async (t) => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, editor, "note");
  const save = (edits: number, source: string, by = editor, keep = false) =>
    content.saveDraft(platform, by, { id, edits, source: text(source ? source : []), keep });
  const texts = async () =>
    Promise.all((await content.history(platform, id)).map(({ version }) => content.readVersion(platform, id, version)));
  await save(0, "one");
  const late = await save(0, "late");
  assert.deepEqual(late.saved ? null : [late.html, late.edits, late.draftBy], ["<p>one</p>", 1, "editor"]);
  const both = await Promise.all([save(1, "left"), save(1, "right")]);
  assert.equal(both.filter(({ saved }) => saved).length, 1, "two saves at the same moment");
  await save(2, "two");
  assert.deepEqual(await texts(), ["<h1>note</h1>"], "typing does not fill the history");
  await save(3, "three", owner);
  await save(4, "four", owner, true);
  assert.deepEqual(await texts(), ["<p>three</p>", "<p>two</p>", "<h1>note</h1>"]);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 11 * 60 * 1000 });
  await save(5, "", owner);
  assert.deepEqual((await texts())[0], "<p>four</p>", "nor does deleting everything lose it");
  await save(6, "five", owner);
  assert.equal((await texts()).length, 4);
});

test("names and metadata are checked", async () => {
  const { platform } = await createPlatform();
  const create = (path: string) => content.create(platform, editor, path);
  for (const bad of ["../x", ".hidden", "a/../b", "a?b", "/x", "x /", ""]) {
    await assert.rejects(create(bad), { name: "Problem" }, bad);
  }
  await assert.rejects(create("api/"), problem(/used by the site/));
  await assert.rejects(create("Login"), problem(/used by the site/));
  await assert.rejects(create("missing/x"), problem(/no folder/));
  const { id } = await create("a");
  await assert.rejects(create("a.txt"), problem(/already taken/));
  await assert.rejects(create("a/"), problem(/already taken/));
  let edits = 0;
  const publishText = async (source: string) => {
    assert.ok((await content.saveDraft(platform, editor, { id, edits: edits++, source })).saved);
    await content.publish(platform, editor, id, edits);
  };
  await assert.rejects(publishText(text([], { date: "tomorrow" })), problem(/YYYY/));
  for (const bad of ["words", '{"attributes":[["a",1]],"content":[]}', '{"attributes":[],"content":[{"_type":"block"}]}']) {
    await assert.rejects(content.saveDraft(platform, editor, { id, edits, source: bad }), problem(/can't be read/));
  }
  await assert.rejects(create("idea.md"), problem(/Leave out \.md/));
  await assert.rejects(content.move(platform, editor, id, "a.txt"), problem(/no extension/));
  assert.equal((await create("v1.2")).url, "/v1.2/");
  const set = (name: string, value: string | Block) => content.setAttribute(platform, editor, { id, name, value: typeof value === "string" ? toBlock(value) : value });
  await assert.rejects(set("date", "later"), problem(/YYYY/));
  await assert.rejects(set("published", "no"), problem(/published/));
  assert.deepEqual((await loadSite(platform.db, false)).nodes, []);
});

test("attributes change one by one", async () => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, editor, "note");
  await content.saveDraft(platform, editor, { id, edits: 0, source: text("Text", { summary: "Old", stack: "Liquid" }) });
  const set = (name: string, value: string | Block) => content.setAttribute(platform, editor, { id, name, value: typeof value === "string" ? toBlock(value) : value });
  await Promise.all([set("summary", "New one"), set("With", block(link("Me", "https://ok.example"))), set("date", "2026-12-23")]);
  await set("stack", "");
  const [node] = (await loadSite(platform.db, true)).nodes;
  assert.deepEqual([node.summary, node.detail], ["New one", "2026-12-23"]);
  assert.deepEqual(new Map(node.metadata), new Map([["With", '<a href="https://ok.example">Me</a>'], ["Date", "2026-12-23"]]));
  assert.equal(node.html, "<p>Text</p>");
  await assert.rejects(content.setAttribute(platform, writer, { id: (await content.create(platform, editor, "b.txt")).id, name: "a", value: toBlock("b") }), problem(/no attributes/));
});

test("every kind of block has its element", async () => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, editor, "all");
  const cell = (value: Block): Block => ({ _type: "cell", _key: "c", value: [value] });
  const row = (...cells: Block[]): Block => ({ _type: "row", _key: "r", cells: cells.map(cell) });
  const source = text(
    [
      block("Old", { style: "h1" }),
      block("a", { listItem: "bullet", level: 1 }),
      block("b", { listItem: "bullet", level: 2 }),
      block("One", { listItem: "number", level: 1 }),
      block("Said", { style: "blockquote" }),
      { _type: "table", _key: "t", headerRows: 1, rows: [row(block("a"), block("b")), row(block("1"), block({ text: "2", marks: ["strong"] }))] },
      { _type: "code", _key: "x", language: "js", code: "<x>" },
    ],
    { summary: "Short" },
  );
  await content.saveDraft(platform, editor, { id, edits: 0, source });
  const { html, summary, raw } = (await loadSite(platform.db, true)).nodes[0];
  assert.deepEqual([summary, raw], ["Short", null]);
  assert.equal(
    html,
    "<h1>Old</h1><ul><li>a<ul><li>b</li></ul></li></ul><ol><li>One</li></ol><blockquote>Said</blockquote>" +
      "<table><tbody><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><strong>2</strong></td></tr></tbody></table><pre><code>&lt;x&gt;</code></pre>",
  );
  const { source: now } = await content.read(platform, id);
  assert.equal(now, source, "saving and reading change nothing");
  await content.publish(platform, editor, id, 1);
});

test("folders move, go to the trash and come back with their contents", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const paths = async () => (await loadSite(db, true)).nodes.map((node) => `${node.path} ${node.url}`);
  const a = await content.create(platform, editor, "a/");
  await content.create(platform, editor, "a/b/");
  const c = await content.create(platform, editor, "a/b/c");
  await content.create(platform, editor, "ab");
  assert.equal(await content.move(platform, editor, a.id, "z/"), "/z/");
  assert.deepEqual(await paths(), ["z/ /z/", "z/b/ /z/b/", "z/b/c /z/b/c/", "ab /ab/"]);
  await assert.rejects(content.move(platform, editor, a.id, "z/b/z/"), problem(/into itself/));
  await assert.rejects(content.move(platform, editor, a.id, "ab/"), problem(/already taken/));
  await assert.rejects(content.move(platform, editor, c.id, "c.txt/"), problem(/extension/));
  await content.remove(platform, editor, a.id);
  assert.deepEqual(await paths(), ["ab /ab/"]);
  assert.deepEqual((await content.trash(platform)).map(({ path }) => path), ["z/"]);
  await content.restore(platform, editor, a.id);
  assert.equal((await paths()).length, 4);
  await content.remove(platform, editor, a.id);
  await assert.rejects(content.emptyTrash(platform, editor), problem(/Only owners/));
  await content.emptyTrash(platform, owner);
  assert.deepEqual(await content.trash(platform), []);
  assert.deepEqual(await content.history(platform, c.id), []);
});

test("old addresses and links lead to what was renamed", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const folder = await content.create(platform, editor, "a/");
  const note = await content.create(platform, editor, "a/one");
  const other = await content.create(platform, editor, "other");
  await content.saveDraft(platform, editor, { id: other.id, edits: 0, source: text(block(link("one", "/a/one"))) });
  await content.publish(platform, editor, other.id, 1);
  await content.move(platform, editor, note.id, "a/two");
  await content.move(platform, editor, folder.id, "b/");
  const html = async () => (await loadSite(db, true)).nodes.find(({ id }) => id === other.id)?.html;
  assert.equal(await html(), '<p><a href="/b/two/">one</a></p>');
  assert.deepEqual([await findMoved(db, true, "/a/one/"), await findMoved(db, true, "/a/two/"), await findMoved(db, true, "/a/")], ["/b/two/", "/b/two/", "/b/"]);
  assert.equal(await findMoved(db, false, "/a/one/"), undefined, "drafts stay a secret");
  await content.create(platform, editor, "a/");
  await content.create(platform, editor, "a/one");
  assert.equal(await html(), '<p><a href="/b/two/">one</a></p>', "a link stays with what it was made for");
  assert.equal(await findMoved(db, true, "/a/one/"), undefined);
});

test("links and images in a text keep working when it moves", async () => {
  const { platform, directory } = await createPlatform();
  const { db } = platform;
  const upload = (name: string) => addFile(platform, editor, { folder: "a/", name, type: "image/png" }, bytes(PNG));
  const all = async () => (await loadSite(db, true)).nodes;
  const idOf = async (path: string) => (await all()).find((node) => node.path === path)?.id as string;
  await content.create(platform, editor, "a/");
  await content.create(platform, editor, "b/");
  await upload("pic.png");
  const { id } = await content.create(platform, editor, "a/note");
  await content.create(platform, editor, "a/other");
  const source = text([image("pic.png"), block([link("one", "other#part"), link("two", "later"), link("web", "https://ok.example/?a=1#b")])], { see: block(link("three", "other")) });
  await content.saveDraft(platform, editor, { id, edits: 0, source });
  // Not there when the text was saved.
  await content.create(platform, editor, "a/later");

  const check = async (picture: string, other: string, why: string) => {
    const node = (await all()).find((each) => each.id === id);
    const found = [...(node?.html ?? "").matchAll(/(?:src|<a href)="([^"]+)"/g)].map(([, href]) => href);
    assert.deepEqual(found, [picture, picture, `${other}/#part`, "/a/later/", "https://ok.example/?a=1#b"], why);
    const { source } = await content.read(platform, id);
    assert.deepEqual([...source.matchAll(/"(?:href|src)":"([^"]+)"/g)].map(([, href]) => href), [other, picture, `${other}#part`, "/a/later", "https://ok.example/?a=1#b"], why);
    assert.doesNotMatch(source + JSON.stringify(node), /entry:/, "ids stay in the database");
  };
  await check("/a/pic.png", "/a/other", "as written");
  await content.move(platform, editor, id, "b/note");
  await check("/a/pic.png", "/a/other", "the text moved");
  await content.move(platform, editor, await idOf("a/pic.png"), "a/new.png");
  await content.move(platform, editor, await idOf("a/other"), "b/other");
  await check("/a/new.png", "/b/other", "the targets moved");
  // A file with the same name takes the place of the old one.
  await upload("new.png");
  await check("/a/new.png", "/b/other", "the file was replaced");
  await content.emptyTrash(platform, owner);
  await check("/a/new.png", "/b/other", "the old file is gone for good");

  const { edits } = await content.read(platform, id);
  await content.publish(platform, editor, id, edits);
  const saved = await content.saveDraft(platform, editor, { id, edits, source: (await content.read(platform, id)).source });
  assert.equal(saved.saved, true);
  assert.equal((await all()).find((each) => each.id === id)?.edited, false, "nothing was changed");

  await db.update(entry).set({ source: text("x") }).where(eq(entry.path, ""));
  const target = path.join(directory, "links");
  await exportTo(platform, target);
  assert.doesNotMatch(readFileSync(path.join(target, "b/note.note.json"), "utf8"), /entry:/);
  await content.hide(platform, editor, await idOf("b/other"));
  await content.create(platform, editor, "a/other");
  await content.publish(platform, editor, await idOf("a/other"), 0);
  const visitors = (await loadSite(db, false)).nodes.find((each) => each.id === id)?.html ?? "";
  assert.doesNotMatch(visitors, /entry:|href="\/a\/other/, "a hidden target doesn't become another one");
});

test("nothing in a note can run code", async () => {
  const { platform } = await createPlatform();
  const { id } = await content.create(platform, writer, "note");
  await content.saveDraft(platform, writer, {
    id,
    edits: 0,
    source: text(
      [
        block('T <script>alert(1)</script> <b onclick="x">b</b>', { style: "h1" }),
        block(["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "//evil.example"].map((href) => link("a", href))),
        block(link("ok", "https://ok.example")),
        block("x", { style: '"><script>', listItem: '"><script>' }),
        image("javascript:alert(1)", '"><script>'),
        image('https://ok.example/" onerror="alert(1)', '" onload="x'),
        { _type: "code", _key: "c", code: "</code><script>" },
        { _type: "html", _key: "h", html: "<script>alert(1)</script>" },
        { _type: "<script>", _key: "s" },
      ],
      { x: block([link("m", "javascript:alert(1)"), "<img src=x onerror=alert(1)>"]) },
    ),
  });
  const [{ html, metadata }] = (await loadSite(platform.db, true)).nodes;
  const all = html + metadata.map(([, value]) => value).join();
  assert.doesNotMatch(all, /<(script|b|img src="?x)\b/i);
  assert.doesNotMatch(all, /href="(?!https:\/\/ok\.example)/i);
  // What is inside of quotes is only a value.
  assert.doesNotMatch(all.replace(/"[^"]*"/g, '""'), /<[^>]* on\w+=/i);
});

test("links and images are found next to the note", async () => {
  const { platform } = await createPlatform();
  await content.create(platform, editor, "a/");
  await content.create(platform, editor, "b");
  const { id } = await content.create(platform, editor, "a/note");
  assert.equal(await addFile(platform, writer, { folder: "a/", name: "dot one.png", type: "image/png" }, bytes(PNG)), "/a/dot%20one/");
  await content.saveDraft(platform, editor, { id, edits: 0, source: text(block([image("dot one.png", "Dot"), link("b", "../b#x"), link("gone", "gone")])) });
  const node = (await loadSite(platform.db, true)).nodes.find(({ path }) => path === "a/note");
  assert.match(node?.html ?? "", /<a href="\/a\/dot%20one.png"><img src="\/a\/dot%20one.png" alt="Dot" width="1" height="1"/);
  assert.match(node?.html ?? "", /<a href="\/b\/#x">/);
  assert.match(node?.html ?? "", /class="broken"/);
  await assert.rejects(addFile(platform, editor, { folder: "a/", name: "x.png", type: "image/png" }, bytes(Buffer.from("no"))), problem(/not an image/));
});

test("a file that a note shows has no row of its own for visitors", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const add = (folder: string, name: string) => addFile(platform, owner, { folder, name, type: "image/png" }, bytes(PNG));
  const paths = async (all = false) => (await loadSite(db, all)).nodes.map(({ path }) => path);
  await content.create(platform, owner, "images/");
  const { id } = await content.create(platform, owner, "note");
  for (const name of ["text.png", "meta.png", "linked.png"]) await add("images/", name);
  const publish = async (source: string) => {
    const { edits } = (await loadSite(db, true)).nodes.find((node) => node.id === id) as { edits: number };
    await content.saveDraft(platform, owner, { id, edits, source });
    await content.publish(platform, owner, id, edits + 1);
  };
  const folder = (await loadSite(db, true)).nodes.find(({ path }) => path === "images/") as { id: string; edits: number };
  await content.publish(platform, owner, folder.id, folder.edits);

  await publish(text(block([image("images/text.png", "Text"), link("file", "images/linked.png")]), { Logo: block(image("images/meta.png", "Logo")) }));
  assert.deepEqual(await paths(), ["images/", "images/linked.png", "note"]);
  assert.equal((await paths(true)).length, 5);
  assert.ok(await findOriginal(db, false, "/images/text.png"));
  assert.equal(await findRowless(db, "/images/text/"), "/images/text.png");
  assert.equal(await findRowless(db, "/images/linked/"), undefined);

  await publish(text(["meta", "text", "linked"].map((name) => image(`images/${name}.png`))));
  assert.deepEqual(await paths(), ["note"]);
  await publish(text("nothing"));
  assert.equal((await paths()).length, 5);
});

test("media belong to texts and are not in the tree", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const add = (who: typeof owner, name: string) => addFile(platform, who, { folder: "media/", name, type: "image/png" }, bytes(PNG));
  const isPublic = async (url: string) => (await findOriginal(db, false, url)) !== undefined;
  const { id } = await content.create(platform, writer, "note");
  const shot = await add(writer, "Screenshot 2026-12-23 at 10.15\u202fAM.PNG");
  assert.equal(shot, "/media/Screenshot-2026-12-23-at-10-15-AM.png");
  assert.equal(await add(writer, "image.png"), "/media/image.png");
  assert.equal(await add(writer, "image.png"), "/media/image-2.png");
  await assert.rejects(add(owner, "slides.pdf"), problem(/can't be shown/));
  assert.deepEqual((await loadSite(db, true)).nodes.map(({ path }) => path), ["note"]);

  await content.saveDraft(platform, writer, { id, edits: 0, source: text([image(shot, "Shot")]) });
  assert.match((await loadSite(db, true)).nodes[0].html, /<img src="\/media\/Screenshot[^"]+" alt="Shot" width="1" height="1"/);
  assert.equal(await isPublic(shot), false, "only its draft uses it");
  await content.publish(platform, editor, id, 1);
  assert.equal(await isPublic(shot), true);
  assert.equal(await isPublic("/media/image.png"), false);

  const list = await listMedia(platform);
  const find = (url: string) => list.find((medium) => medium.url === url) as (typeof list)[number];
  assert.deepEqual([find(shot).usedIn, find("/media/image.png").usedIn], [["note"], []]);
  await assert.rejects(removeMedium(platform, writer, find(shot).id), problem(/Visitors can see/));
  await removeMedium(platform, writer, find("/media/image.png").id);
  assert.equal(await add(writer, "image.png"), "/media/image-3.png", "names in the trash stay taken");
  await content.restore(platform, editor, find("/media/image.png").id);
  assert.equal((await listMedia(platform)).length, 4);

  await removeMedium(platform, editor, find(shot).id);
  assert.match((await loadSite(db, false)).nodes[0].html, /class="broken"/);
  await content.emptyTrash(platform, owner);
  assert.equal(await platform.files.get(find(shot).id), null);
  for (const path of ["media/", "media/note"]) {
    await assert.rejects(content.create(platform, owner, path), problem(/used by the site/));
  }
});

test("search by meaning follows edits and never shows drafts", async () => {
  const { platform, settled } = await createPlatform();
  const add = async (path: string, words: string) => {
    const { id } = await content.create(platform, editor, path);
    await content.saveDraft(platform, editor, { id, edits: 0, source: text([block("Title", { style: "h1" }), words]) });
    await content.publish(platform, editor, id, 1);
    return id;
  };
  const songs = await add("one", "A long enough paragraph about how a song is made here.");
  await add("two", "A long enough paragraph about the database and its tables.");
  assert.equal(await updateIndex(platform), 2);
  assert.equal(await updateIndex(platform), 0);
  await content.hide(platform, editor, songs);
  assert.deepEqual(await search(platform, "music"), []);
  await content.publish(platform, editor, songs, 1);
  const [found] = await search(platform, "music");
  assert.equal(found.url, "/one/");
  assert.match(found.text, /^A long enough/);
  await content.saveDraft(platform, editor, { id: songs, edits: 1, source: text("Now a long enough paragraph about a garden instead of it.") });
  await updateIndex(platform);
  assert.equal((await search(platform, "music")).length, 1, "the draft can't be found");
  await content.publish(platform, editor, songs, 2);
  await settled();
  await updateIndex(platform);
  assert.deepEqual(await search(platform, "music"), []);
  assert.equal((await search(platform, "plant")).length, 1);
});

test("an export can be imported again without changes", async () => {
  const { platform, directory } = await createPlatform();
  const source = path.join(directory, "in");
  const file = (blocks: (string | Block)[], attributes = {}, more = {}) => `${JSON.stringify({ ...more, ...JSON.parse(text(blocks, attributes)) }, null, 2)}\n`;
  const files: Record<string, string | Buffer> = {
    ".folder.json": file([block("My site", { style: "h1" }), "Hello."], { summary: "All of it" }),
    "log/.folder.json": file([block("Log", { style: "h1" })]),
    "log/2026-01-02-first.note.json": file([block("First", { style: "h1" })], { date: "2026-01-02", summary: "First" }),
    "log/2026-01-03-next.note.json": file([block("Next", { style: "h1" })]),
    "log/dot.png": PNG,
    "media/logo.png": PNG,
    "draft.note.json": file([block("Draft", { style: "h1" })], { summary: "Later" }, { published: false }),
    "plain.txt": "---\nnot metadata\n",
  };
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(source, name)), { recursive: true });
    writeFileSync(path.join(source, name), data);
  }
  await assert.rejects(importFrom(platform, source, false), problem(/--replace/));
  assert.equal(await importFrom(platform, source, true), 7);
  const site = await loadSite(platform.db, false);
  assert.equal(site.name, "My site");
  assert.deepEqual(site.nodes.map(({ path }) => path), ["log/", "log/2026-01-03-next", "log/2026-01-02-first", "log/dot.png", "plain.txt", "feed.xml"]);
  assert.match(renderFeed(site, "https://x.example"), /<link>https:\/\/x\.example\/log\/2026-01-02-first\/<\/link>/);
  writeFileSync(path.join(source, "long.txt"), "x".repeat(1_000_001));
  await assert.rejects(importFrom(platform, source, true), problem(/long\.txt: This text is too long/));
  const target = path.join(directory, "out");
  await exportTo(platform, target);
  for (const [name, data] of Object.entries(files)) {
    assert.deepEqual(readFileSync(path.join(target, name)), Buffer.from(data), name);
  }
});
