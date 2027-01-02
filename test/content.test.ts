import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { entry, revision } from "../src/db/schema.ts";
import * as content from "../src/content/changes.ts";
import { loadDraft, withPatch } from "../src/content/site-diff.ts";
import { applyPatch } from "../src/content/patch.ts";
import { readAddress, writeAddress } from "../src/ui/address.ts";
import { withoutRest } from "../src/ui/deferred-content.ts";
import { featuresFor } from "../src/content/features.ts";
import { pageHead } from "../src/ui/head.ts";
import { previewLines } from "../src/server/preview.ts";
import { search, updateIndex } from "../src/search/index.ts";
import { listMedia, removeMedium } from "../src/content/media.ts";
import { addFile } from "../src/content/uploads.ts";
import { exportTo, importFrom } from "../cli/transfer.ts";
import { findMoved, findOriginal, findRowless, loadSite, renderFeed } from "../src/content/tree.ts";
import { type Block, type Document, toBlock, writeDocument } from "../src/content/document.ts";
import { baseOf, isFileAddress } from "../src/content/paths.ts";
import { handle } from "../src/server/handler.ts";
import { create, createPlatform, person, publish as publishPath } from "./setup.ts";
import { block, image, link, text } from "./text.ts";

const [owner, editor, writer] = [person("owner"), person("editor"), person("writer")];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const bytes = (data: Buffer) => new Uint8Array(data).buffer;
const problem = (pattern: RegExp) => ({ name: "Problem", message: pattern });

test("drafts stay hidden until an editor publishes them", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const paths = async (drafts: boolean) => (await loadSite(db, drafts ? "drafts" : "public")).nodes.map((node) => node.path);
  const folder = await create(platform, editor, "work/");
  const note = await create(platform, writer, "work/idea");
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
  await assert.rejects(content.saveDraft(platform, writer, { id: note.id, edits: 0, text: text("x") }), denied);
  await assert.rejects(content.remove(platform, writer, note.id), denied);
  await assert.rejects(content.rename(platform, writer, note.id, "other"), denied);
});

test("links to drafts lead nowhere for visitors", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const { id } = await create(platform, editor, "open");
  await create(platform, editor, "other");
  await content.saveDraft(platform, editor, { id, edits: 0, text: text(block([link("other", "other")])) });
  await content.publish(platform, editor, id, 1);
  const { nodes } = await loadSite(db, "public");
  assert.deepEqual(
    nodes.map(({ path }) => path),
    ["open"],
  );
  assert.doesNotMatch(nodes[0].html, /href/);
});

test("nothing is left of a discarded draft when the links of the text are as they were imported", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  await create(platform, editor, "other");
  const { id } = await create(platform, editor, "note");
  const imported = writeDocument(text(block([link("other", "other")])));
  await db.update(entry).set({ source: imported, published: true }).where(eq(entry.id, id));
  await content.saveDraft(platform, editor, { id, edits: 0, text: text("changed") });
  await content.discard(platform, editor, id, 1);
  const read = () => db.select({ source: entry.source, draft: entry.draft }).from(entry).where(eq(entry.id, id));
  assert.deepEqual(await read(), [{ source: imported, draft: null }]);
});

test("visitors get the published text until the draft is published", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const { id } = await create(platform, editor, "note");
  const save = (edits: number, source: string) => content.saveDraft(platform, editor, { id, edits, text: text(source) });
  const show = async (drafts: boolean) =>
    (await loadSite(db, drafts ? "drafts" : "public")).nodes.map(({ html, state }) => `${html.trim()} ${state?.edited ?? false}`);
  assert.deepEqual(await save(0, "first"), { saved: true, edits: 1 });
  await content.publish(platform, editor, id, 1);
  assert.deepEqual(await show(false), ["<p>first</p> false"]);
  assert.deepEqual(await save(1, "second"), { saved: true, edits: 2 });
  assert.deepEqual(await show(false), ["<p>first</p> false"]);
  assert.deepEqual(await show(true), ["<p>second</p> true"]);
  assert.doesNotMatch(JSON.stringify(await loadSite(db, "public")), /second|"state":\{/);
  await assert.rejects(content.publish(platform, editor, id, 1), problem(/changed this/));
  assert.deepEqual(await show(false), ["<p>first</p> false"]);
  await content.discard(platform, editor, id, 2);
  assert.deepEqual(await show(true), ["<p>first</p> false"]);
  const history = await content.history(platform, id);
  assert.deepEqual(
    history.map(({ version, isDraft }) => [version, isDraft]),
    [
      [3, true],
      [2, false],
      [1, false],
    ],
  );
  assert.equal(await content.readVersion(platform, id, 3), "<p>second</p>", "a discarded draft can be found again");
  await content.hide(platform, editor, id);
  assert.deepEqual(await show(false), []);
});

test("publishing says so when someone else was faster, also without a draft", async () => {
  const { platform } = await createPlatform();
  const { id } = await create(platform, editor, "note");
  await assert.rejects(content.publish(platform, editor, id, 1), problem(/changed this/));
  assert.deepEqual((await loadSite(platform.db, "public")).nodes, []);
  await content.publish(platform, editor, id, 0);
  assert.equal((await loadSite(platform.db, "public")).nodes.length, 1);
});

test("digits after a dot belong to the name", () => {
  assert.deepEqual(["/v1.2", "/a/cat.png", "/a/", "/feed.xml"].map(isFileAddress), [false, true, false, true]);
  assert.deepEqual(["v1.2", "cat.png", "v1.2.txt"].map(baseOf), ["v1.2", "cat", "v1.2"]);
});

test("a draft based on an old one writes nothing, and replaced drafts are kept", async (t) => {
  const { platform } = await createPlatform();
  const { id } = await create(platform, editor, "note");
  const save = (edits: number, source: string, by = editor, keep = false) =>
    content.saveDraft(platform, by, { id, edits, text: text(source ? source : []), keep });
  const texts = async () => Promise.all((await content.history(platform, id)).map(({ version }) => content.readVersion(platform, id, version)));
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
  const make = (path: string) => create(platform, editor, path);
  for (const bad of ["../x", ".hidden", "a/../b", "a?b", "/x", "x /", ""]) {
    await assert.rejects(make(bad), { name: "Problem" }, bad);
  }
  await assert.rejects(make("api/"), problem(/used by the site/));
  await assert.rejects(make("Login"), problem(/used by the site/));
  await assert.rejects(make("missing/x"), problem(/folder no longer exists/));
  const { id } = await make("a");
  await assert.rejects(make("a.txt"), problem(/Leave out \.txt/));
  await assert.rejects(make("a/"), problem(/already taken/));
  let edits = 0;
  const publishText = async (text: Document) => {
    assert.ok((await content.saveDraft(platform, editor, { id, edits: edits++, text })).saved);
    await content.publish(platform, editor, id, edits);
  };
  await assert.rejects(publishText(text([], { date: "tomorrow" })), problem(/YYYY/));
  for (const bad of ["words", { attributes: [["a", 1]], content: [] }, { attributes: [], content: [{ _type: "block" }] }] as unknown as Document[]) {
    await assert.rejects(content.saveDraft(platform, editor, { id, edits, text: bad }), problem(/can't be read/));
  }
  await assert.rejects(make("idea.md"), problem(/Leave out \.md/));
  await assert.rejects(content.rename(platform, editor, id, "a.txt"), problem(/no extension/));
  assert.equal((await make("v1.2")).url, "/v1.2/");
  const set = (name: string, value: string | Block) =>
    content.setAttribute(platform, editor, { id, name, value: typeof value === "string" ? toBlock(value) : value });
  await assert.rejects(set("date", "later"), problem(/YYYY/));
  await assert.rejects(set("published", "no"), problem(/published/));
  assert.deepEqual((await loadSite(platform.db, "public")).nodes, []);
});

test("attributes change one by one", async () => {
  const { platform } = await createPlatform();
  const { id } = await create(platform, editor, "note");
  await content.saveDraft(platform, editor, { id, edits: 0, text: text("Text", { summary: "Old", stack: "Liquid" }) });
  const set = (name: string, value: string | Block) =>
    content.setAttribute(platform, editor, { id, name, value: typeof value === "string" ? toBlock(value) : value });
  await Promise.all([set("summary", "New one"), set("With", block(link("Me", "https://ok.example"))), set("date", "2026-12-23")]);
  await set("stack", "");
  const [node] = (await loadSite(platform.db, "drafts")).nodes;
  assert.deepEqual([node.summary, node.detail], ["New one", "2026-12-23"]);
  assert.deepEqual(
    new Map(node.metadata),
    new Map([
      ["With", '<a href="https://ok.example">Me</a>'],
      ["Date", "2026-12-23"],
    ]),
  );
  assert.equal(node.html, "<p>Text</p>");
});

test("every kind of block has its element", async () => {
  const { platform } = await createPlatform();
  const { id } = await create(platform, editor, "all");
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
  await content.saveDraft(platform, editor, { id, edits: 0, text: source });
  const { html, summary, raw } = (await loadSite(platform.db, "drafts")).nodes[0];
  assert.deepEqual([summary, raw], ["Short", null]);
  assert.equal(
    html,
    "<h1>Old</h1><ul><li>a<ul><li>b</li></ul></li></ul><ol><li>One</li></ol><blockquote>Said</blockquote>" +
      "<table><tbody><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><strong>2</strong></td></tr></tbody></table><pre><code>&lt;x&gt;</code></pre>",
  );
  const { text: now } = await content.read(platform, id);
  assert.deepEqual(now, source, "saving and reading change nothing");
  await content.publish(platform, editor, id, 1);
});

test("folders move, go to the trash and come back with their contents", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const paths = async () => (await loadSite(db, "drafts")).nodes.map((node) => `${node.path} ${node.url}`);
  const a = await create(platform, editor, "a/");
  const b = await create(platform, editor, "a/b/");
  const c = await create(platform, editor, "a/b/c");
  await create(platform, editor, "ab");
  assert.deepEqual(await content.rename(platform, editor, a.id, "z"), { name: "z/", url: "/z/" });
  assert.deepEqual(await paths(), ["z/ /z/", "z/b/ /z/b/", "z/b/c /z/b/c/", "ab /ab/"]);
  await assert.rejects(content.move(platform, editor, a.id, b.id), problem(/into itself/));
  await assert.rejects(content.rename(platform, editor, a.id, "ab"), problem(/already taken/));
  for (const [name, why] of [
    ["c.png", /extension/],
    ["b/c", /can't have a \//],
    ["", /Write a name/],
  ] as const) {
    await assert.rejects(content.rename(platform, editor, c.id, name), problem(why));
  }
  await content.remove(platform, editor, a.id);
  assert.deepEqual(await paths(), ["ab /ab/"]);
  assert.deepEqual(
    (await content.trash(platform)).map(({ path }) => path),
    ["z/"],
  );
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
  const folder = await create(platform, editor, "a/");
  const note = await create(platform, editor, "a/one");
  const other = await create(platform, editor, "other");
  await content.saveDraft(platform, editor, { id: other.id, edits: 0, text: text(block(link("one", "/a/one"))) });
  await content.publish(platform, editor, other.id, 1);
  await content.rename(platform, editor, note.id, "two");
  await content.rename(platform, editor, folder.id, "b");
  const html = async () => (await loadSite(db, "drafts")).nodes.find(({ id }) => id === other.id)?.html;
  assert.equal(await html(), '<p><a href="/b/two/">one</a></p>');
  assert.deepEqual(
    [await findMoved(db, "drafts", "/a/one/"), await findMoved(db, "drafts", "/a/two/"), await findMoved(db, "drafts", "/a/")],
    ["/b/two/", "/b/two/", "/b/"],
  );
  assert.equal(await findMoved(db, "public", "/a/one/"), undefined, "drafts stay a secret");
  await create(platform, editor, "a/");
  await create(platform, editor, "a/one");
  assert.equal(await html(), '<p><a href="/b/two/">one</a></p>', "a link stays with what it was made for");
  assert.equal(await findMoved(db, "drafts", "/a/one/"), undefined);
});

test("links and images in a text keep working when it moves", async () => {
  const { platform, directory } = await createPlatform();
  const { db } = platform;
  const upload = (name: string) => addFile(platform, editor, { folder: "a/", name, type: "image/png" }, bytes(PNG));
  const all = async () => (await loadSite(db, "drafts")).nodes;
  const idOf = async (path: string) => (await all()).find((node) => node.path === path)?.id as string;
  await create(platform, editor, "a/");
  await create(platform, editor, "b/");
  await upload("pic.png");
  const { id } = await create(platform, editor, "a/note");
  await create(platform, editor, "a/other");
  const source = text([image("pic.png"), block([link("one", "other#part"), link("two", "later"), link("web", "https://ok.example/?a=1#b")])], {
    see: block(link("three", "other")),
  });
  await content.saveDraft(platform, editor, { id, edits: 0, text: source });
  // Not there when the text was saved.
  await create(platform, editor, "a/later");

  const check = async (picture: string, other: string, why: string) => {
    const node = (await all()).find((each) => each.id === id);
    const found = [...(node?.html ?? "").matchAll(/(?:src|<a href)="([^"]+)"/g)].map(([, href]) => href);
    assert.deepEqual(found, [picture, picture, `${other}/#part`, "/a/later/", "https://ok.example/?a=1#b"], why);
    const source = JSON.stringify((await content.read(platform, id)).text);
    assert.deepEqual(
      [...source.matchAll(/"(?:href|src)":"([^"]+)"/g)].map(([, href]) => href),
      [other, picture, `${other}#part`, "/a/later", "https://ok.example/?a=1#b"],
      why,
    );
    assert.doesNotMatch(source + JSON.stringify(node), /entry:/, "ids stay in the database");
  };
  await check("/a/pic.png", "/a/other", "as written");
  await content.move(platform, editor, id, await idOf("b/"));
  await check("/a/pic.png", "/a/other", "the text moved");
  await content.rename(platform, editor, await idOf("a/pic.png"), "new");
  await content.move(platform, editor, await idOf("a/other"), await idOf("b/"));
  await check("/a/new.png", "/b/other", "the targets moved");
  // A file with the same name takes the place of the old one.
  await upload("new.png");
  await check("/a/new.png", "/b/other", "the file was replaced");
  await content.emptyTrash(platform, owner);
  await check("/a/new.png", "/b/other", "the old file is gone for good");

  const { edits } = await content.read(platform, id);
  await content.publish(platform, editor, id, edits);
  const saved = await content.saveDraft(platform, editor, { id, edits, text: (await content.read(platform, id)).text });
  assert.equal(saved.saved, true);
  assert.equal((await all()).find((each) => each.id === id)?.state?.edited, false, "nothing was changed");

  await db
    .update(entry)
    .set({ source: writeDocument(text("x")) })
    .where(eq(entry.path, ""));
  const target = path.join(directory, "links");
  await exportTo(platform, target);
  assert.doesNotMatch(readFileSync(path.join(target, "b/note.note.json"), "utf8"), /entry:/);
  await content.hide(platform, editor, await idOf("b/other"));
  await create(platform, editor, "a/other");
  await content.publish(platform, editor, await idOf("a/other"), 0);
  const visitors = (await loadSite(db, "public")).nodes.find((each) => each.id === id)?.html ?? "";
  assert.doesNotMatch(visitors, /entry:|href="\/a\/other/, "a hidden target doesn't become another one");
});

test("nothing in a note can run code", async () => {
  const { platform } = await createPlatform();
  const { id } = await create(platform, writer, "note");
  await content.saveDraft(platform, writer, {
    id,
    edits: 0,
    text: text(
      [
        block('T <script>alert(1)</script> <b onclick="x">b</b>', { style: "h1" }),
        block(
          ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,x", "//evil.example"].map((href) =>
            link("a", href),
          ),
        ),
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
  const [{ html, metadata }] = (await loadSite(platform.db, "drafts")).nodes;
  const all = html + metadata.map(([, value]) => value).join();
  assert.doesNotMatch(all, /<(script|b|img src="?x)\b/i);
  assert.doesNotMatch(all, /href="(?!https:\/\/ok\.example)/i);
  // What is inside of quotes is only a value.
  assert.doesNotMatch(all.replace(/"[^"]*"/g, '""'), /<[^>]* on\w+=/i);
});

test("links and images are found next to the note", async () => {
  const { platform } = await createPlatform();
  await create(platform, editor, "a/");
  await create(platform, editor, "b");
  const { id } = await create(platform, editor, "a/note");
  assert.equal(await addFile(platform, writer, { folder: "a/", name: "dot one.png", type: "image/png" }, bytes(PNG)), "/a/dot%20one/");
  await content.saveDraft(platform, editor, { id, edits: 0, text: text(block([image("dot one.png", "Dot"), link("b", "../b#x"), link("gone", "gone")])) });
  const node = (await loadSite(platform.db, "drafts")).nodes.find(({ path }) => path === "a/note");
  assert.match(node?.html ?? "", /<a href="\/a\/dot%20one.png"><img src="\/a\/dot%20one.png" alt="Dot" width="1" height="1"/);
  assert.match(node?.html ?? "", /<a href="\/b\/#x">/);
  assert.match(node?.html ?? "", /class="broken"/);
  await assert.rejects(addFile(platform, editor, { folder: "a/", name: "x.png", type: "image/png" }, bytes(Buffer.from("no"))), problem(/not an image/));
});

test("visitors keep what is deleted until that is published", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const folder = await create(platform, editor, "a/");
  const note = await create(platform, editor, "a/note");
  await publishPath(platform, "a/");
  await publishPath(platform, "a/note");
  const paths = async (version: "public" | "drafts") => (await loadSite(db, version)).nodes.map(({ path }) => path);
  const isMarked = async () => (await loadSite(db, "drafts")).nodes.find(({ id }) => id === folder.id)?.state?.removing;
  await assert.rejects(content.remove(platform, writer, folder.id), problem(/only change drafts/));
  assert.equal(await content.remove(platform, editor, folder.id), false);
  assert.equal(await isMarked(), true);
  assert.deepEqual(await paths("public"), ["a/", "a/note"]);
  assert.deepEqual(await paths("drafts"), ["a/", "a/note"]);
  assert.deepEqual(await content.trash(platform), []);
  const { edits } = (await loadSite(db, "drafts")).nodes[0].state as { edits: number };
  await assert.rejects(content.publish(platform, editor, folder.id, edits), problem(/has deleted this/));
  await assert.rejects(content.publishRemoval(platform, writer, folder.id), problem(/Writers can't publish/));

  await content.keep(platform, editor, folder.id);
  assert.equal(await isMarked(), false);
  await assert.rejects(content.publishRemoval(platform, editor, folder.id), problem(/a moment ago/), "someone else has kept it");

  await content.remove(platform, editor, folder.id);
  await content.publishRemoval(platform, editor, folder.id);
  assert.deepEqual(await paths("public"), []);
  assert.deepEqual(await paths("drafts"), []);
  assert.deepEqual(
    (await content.trash(platform)).map(({ path }) => path),
    ["a/"],
  );
  await content.restore(platform, editor, folder.id);
  assert.equal(await isMarked(), false);
  assert.deepEqual(await paths("public"), ["a/", "a/note"]);

  await content.hide(platform, editor, note.id);
  assert.equal(await content.remove(platform, editor, note.id), true, "a draft goes to the trash at once");
  assert.deepEqual(await paths("drafts"), ["a/"]);
});

test("an upload is a draft until it is published, and what replaces it is as public", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const add = (who: typeof owner) => addFile(platform, who, { folder: "", name: "pic.png", type: "image/png" }, bytes(PNG));
  const isPublic = async () => (await findOriginal(db, "public", "/pic.png")) !== undefined;
  const idOf = async () => (await findOriginal(db, "drafts", "/pic.png"))?.id;
  await add(owner);
  const first = await idOf();
  assert.ok(first);
  assert.equal(await isPublic(), false, "also from an owner");
  await add(editor);
  assert.notEqual(await idOf(), first);
  assert.equal(await isPublic(), false, "in place of a draft");
  await publishPath(platform, "pic.png");
  assert.equal(await isPublic(), true);
  await add(editor);
  assert.equal(await isPublic(), true, "visitors don't lose what they had");
  await assert.rejects(add(writer), problem(/only change drafts/));
});

test("a file that a note shows has no row of its own for visitors", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const add = (folder: string, name: string) => addFile(platform, owner, { folder, name, type: "image/png" }, bytes(PNG));
  const paths = async (all = false) => (await loadSite(db, all ? "drafts" : "public")).nodes.map(({ path }) => path);
  await create(platform, owner, "images/");
  const { id } = await create(platform, owner, "note");
  for (const name of ["text.png", "meta.png", "linked.png"]) {
    await add("images/", name);
    await publishPath(platform, `images/${name}`);
  }
  const publish = async (text: Document) => {
    const { edits } = (await loadSite(db, "drafts")).nodes.find((node) => node.id === id)?.state as { edits: number };
    await content.saveDraft(platform, owner, { id, edits, text });
    await content.publish(platform, owner, id, edits + 1);
  };
  const folder = (await loadSite(db, "drafts")).nodes.find(({ path }) => path === "images/");
  await content.publish(platform, owner, folder?.id ?? "", folder?.state?.edits ?? 0);

  await publish(text(block([image("images/text.png", "Text"), link("file", "images/linked.png")]), { Logo: block(image("images/meta.png", "Logo")) }));
  assert.deepEqual(await paths(), ["images/", "images/linked.png", "note"]);
  assert.equal((await paths(true)).length, 5);
  assert.ok(await findOriginal(db, "public", "/images/text.png"));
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
  const isPublic = async (url: string) => (await findOriginal(db, "public", url)) !== undefined;
  const { id } = await create(platform, writer, "note");
  const shot = await add(writer, "Screenshot 2026-12-23 at 10.15\u202fAM.PNG");
  assert.equal(shot, "/media/Screenshot-2026-12-23-at-10-15-AM.png");
  assert.equal(await add(writer, "image.png"), "/media/image.png");
  assert.equal(await add(writer, "image.png"), "/media/image-2.png");
  await assert.rejects(add(owner, "slides.pdf"), problem(/can't be shown/));
  assert.deepEqual(
    (await loadSite(db, "drafts")).nodes.map(({ path }) => path),
    ["note"],
  );

  await content.saveDraft(platform, writer, { id, edits: 0, text: text([image(shot, "Shot")]) });
  assert.match((await loadSite(db, "drafts")).nodes[0].html, /<img src="\/media\/Screenshot[^"]+" alt="Shot" width="1" height="1"/);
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

  // Other sites ask for the social image, which no text has to use.
  const meta = { title: "", description: "", image: "/media/image-2.png" };
  await content.setSiteMetadata(platform, owner, meta);
  assert.equal(await isPublic(meta.image), true);
  const social = (await listMedia(platform)).filter(({ isSocial }) => isSocial);
  assert.deepEqual(
    social.map(({ url }) => url),
    [meta.image],
  );
  await assert.rejects(removeMedium(platform, writer, social[0].id), problem(/Visitors can see/));
  await removeMedium(platform, editor, social[0].id);
  assert.equal((await loadSite(db, "public")).meta?.image, "", "links don't show what is gone");
  await content.restore(platform, editor, social[0].id);

  await removeMedium(platform, editor, find(shot).id);
  assert.match((await loadSite(db, "public")).nodes[0].html, /class="broken"/);
  await content.emptyTrash(platform, owner);
  assert.equal(await platform.files.get(find(shot).id), null);
  await assert.rejects(create(platform, owner, "media/"), problem(/used by the site/));
});

test("search by meaning follows edits and never shows drafts", async () => {
  const { platform, settled } = await createPlatform();
  const add = async (path: string, words: string) => {
    const { id } = await create(platform, editor, path);
    await content.saveDraft(platform, editor, { id, edits: 0, text: text([block("Title", { style: "h1" }), words]) });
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
  await content.saveDraft(platform, editor, { id: songs, edits: 1, text: text("Now a long enough paragraph about a garden instead of it.") });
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
  const file = (blocks: (string | Block)[], attributes = {}, more = {}) =>
    `${JSON.stringify({ ...more, ...JSON.parse(writeDocument(text(blocks, attributes))) }, null, 2)}\n`;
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
  const site = await loadSite(platform.db, "public");
  assert.equal(site.name, "My site");
  assert.deepEqual(
    site.nodes.map(({ path }) => path),
    ["log/", "log/2026-01-03-next", "log/2026-01-02-first", "log/dot.png", "plain.txt", "feed.xml"],
  );
  assert.match(renderFeed(site, "https://x.example"), /<link>https:\/\/x\.example\/log\/2026-01-02-first\/<\/link>/);
  writeFileSync(path.join(source, "long.note.json"), file(["x".repeat(1_000_001)]));
  await assert.rejects(importFrom(platform, source, true), problem(/long: This text is too long/));
  const target = path.join(directory, "out");
  await exportTo(platform, target);
  const { checkBackup } = await import("../cli/check-backup.ts");
  await checkBackup(target);
  for (const [name, data] of Object.entries(files)) {
    assert.deepEqual(readFileSync(path.join(target, name)), Buffer.from(data), name);
  }
});

test("a patch updates a page to what a fresh one shows", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const editor = person("editor");
  const folder = await create(platform, editor, "a/");
  const other = await create(platform, editor, "b/");
  const note = await create(platform, editor, "a/note");
  const user = await create(platform, editor, "user");
  let page = await loadDraft(db);
  const run = async <T>(work: () => Promise<T>) => {
    const { value, patch } = await withPatch(db, work);
    assert.equal(patch.from, page.version);
    page = applyPatch(page, patch);
    assert.deepEqual({ ...page, moves: [] }, await loadDraft(db));
    return { value, ids: patch.changed.map(({ id }) => id) };
  };
  const link: Block = {
    ...toBlock("see"),
    children: [{ _type: "span", _key: "s", text: "see", marks: ["m"] }],
    markDefs: [{ _type: "link", _key: "m", href: "/a/note/" }],
  };
  assert.deepEqual((await run(() => content.saveDraft(platform, editor, { id: user.id, edits: 0, text: text(link) }))).ids, [user.id]);
  assert.deepEqual((await run(() => content.setAttribute(platform, editor, { id: note.id, name: "summary", value: toBlock("Short") }))).ids, [note.id]);
  // The text with the link shows the new address.
  assert.deepEqual((await run(() => content.rename(platform, editor, note.id, "first"))).ids.sort(), [note.id, user.id].sort());
  assert.deepEqual((await run(() => content.move(platform, editor, folder.id, other.id))).ids.sort(), [folder.id, note.id, user.id].sort());
  assert.deepEqual(readAddress(["/b/", "/b/a/", "/b/a/first/"], "/a/note/", {}, page.moves).open, ["/b/", "/b/a/", "/b/a/first/"]);
  await run(() => content.remove(platform, editor, folder.id));
  await run(() => content.restore(platform, editor, folder.id));
  await run(() => create(platform, editor, "c/"));
  await run(() => content.hide(platform, editor, note.id));
  await create(platform, editor, "elsewhere");
  const missed = (await withPatch(db, async () => {})).patch;
  assert.notEqual(missed.from, page.version);
  const stale = applyPatch(page, missed);
  assert.equal(stale.outOfSync, true);
  assert.equal(stale.version, page.version);
  assert.equal(applyPatch(stale, { ...missed, from: page.version }).outOfSync, true);
});

test("texts that were .txt files become notes", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const words = '  /\\\n /  \\ "é"';
  const old = { url: "/a/sine/", kind: "note" as const, updatedAt: 0, updatedBy: "test", published: true };
  await db.insert(entry).values([
    { ...old, id: "a", path: "a/", url: "/a/", kind: "folder", source: JSON.stringify({ attributes: [], content: [] }) },
    { ...old, id: "old", path: "a/sine.txt", source: words, draft: "new" },
  ]);
  await db.insert(revision).values({ entryId: "old", version: 1, source: words, savedAt: 0, savedBy: "test" });
  const migration = readFileSync(path.join(import.meta.dirname, "../migrations/0005_only_notes.sql"), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) await db.run(sql.raw(statement));
  const node = (await loadSite(db, "public")).nodes.find(({ id }) => id === "old");
  assert.deepEqual([node?.path, node?.url, node?.title], ["a/sine", "/a/sine/", "sine"]);
  assert.equal(node?.html, "<pre><code>  /\\\n /  \\ &quot;é&quot;</code></pre>");
  assert.match(await content.readVersion(platform, "old", 1), /é/);
  assert.deepEqual(
    (await content.read(platform, "old")).text.content.map(({ code }) => code),
    ["new"],
  );
  const response = await handle(platform, new Request("https://site.example/a/sine.txt"), async () => new Response("page"));
  assert.deepEqual([response.status, response.headers.get("location")], [301, "/a/sine/"]);
});

test("sounds play in the tree and in texts", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const add = (folder: string, name: string) => addFile(platform, editor, { folder, name, type: "audio/mpeg" }, bytes(Buffer.from("sound")));
  assert.equal(await add("", "song.mp3"), "/song/");
  assert.equal(await add("media/", "My clip.mp3"), "/media/My-clip.mp3");
  const { id } = await create(platform, editor, "note");
  await content.saveDraft(platform, editor, { id, edits: 0, text: text([image("/media/My-clip.mp3", "Clip")]) });
  const { nodes } = await loadSite(db, "drafts");
  const song = nodes.find(({ path }) => path === "song.mp3");
  assert.equal(song?.kind, "audio");
  assert.match(song?.html ?? "", /^<media-player><audio src="\/song.mp3" [^>]*controls preload="none"><\/audio><\/media-player>$/);
  // Without a link around it, which would get in the way of its controls.
  assert.match(nodes.find(({ path }) => path === "note")?.html ?? "", /<p><media-player><audio src="\/media\/My-clip.mp3" aria-label="Clip"/);
});

test("sounds from before they played get a new address, unless it is taken", async () => {
  const { platform } = await createPlatform();
  const { db } = platform;
  const old = { kind: "file" as const, updatedAt: 0, updatedBy: "test", published: true };
  const files = ["a b.MP3", "c.flac", "taken.mp3", "admin.wav", "plain.txt"];
  await db
    .insert(entry)
    .values([
      ...files.map((path) => ({ ...old, id: path, path, url: `/${encodeURIComponent(path)}` })),
      { ...old, id: "note", kind: "note" as const, path: "taken", url: "/taken/", source: JSON.stringify({ attributes: [], content: [] }) },
    ]);
  const migration = readFileSync(path.join(import.meta.dirname, "../migrations/0008_sounds_open.sql"), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) await db.run(sql.raw(statement));
  const { nodes } = await loadSite(db, "public");
  assert.deepEqual(
    files.map((name) => nodes.find(({ path }) => path === name)).map((node) => [node?.url, node?.kind]),
    [
      ["/a%20b/", "audio"],
      ["/c/", "audio"],
      ["/taken.mp3", "file"],
      ["/admin.wav", "file"],
      ["/plain.txt", "file"],
    ],
  );
});

/** A folder with a dated note, another note and a draft. */
async function createSample() {
  const { platform } = await createPlatform();
  const add = async (path: string, value: Document, isPublished = true) => {
    const { id } = await create(platform, editor, path);
    await content.saveDraft(platform, editor, { id, edits: 0, text: value });
    if (isPublished) await content.publish(platform, editor, id, 1);
  };
  await add("work/", text(["About work"], { summary: "All work" }));
  await add("work/one", text([block("First & <best>", { style: "h1" }), "Words of one"], { summary: "The </script> first", date: "2026-01-02" }));
  await add("work/two", text(["Words of two"], { by: "Someone" }));
  await add("work/secret", text(["Words of secret"]), false);
  return platform;
}

test("a page only has the texts that are open at its address", async () => {
  const platform = await createSample();
  const site = {
    ...(await loadSite(platform.db, "public")),
    origin: "https://site.example",
    features: featuresFor(new Map(), false),
    isEditing: false as const,
    viewer: null,
  };
  const at = (pathname: string, searchStr = "") => withoutRest(site, { pathname, searchStr });
  const shown = (page: ReturnType<typeof at>) => page.nodes.filter(({ html, metadata }) => html || metadata.length).map(({ path }) => path);
  assert.deepEqual(shown(at("/")), []);
  assert.deepEqual(shown(at("/work/one/")), ["work/", "work/one"]);
  assert.deepEqual(shown(at("/", "?open=work/two")), ["work/two"]);
  assert.deepEqual(shown(at("/", "?full=work/two")), ["work/two"]);
  assert.deepEqual(
    at("/work/two/").nodes.map(({ name, summary, detail }) => [name, summary, detail]),
    site.nodes.map(({ name, summary, detail }) => [name, summary, detail]),
  );
  assert.equal(at("/").root.html, site.root.html);
  const person = { ...site, viewer: { id: "editor", name: "a", role: "editor" as const, largest: 1 } };
  assert.equal(withoutRest(person, { pathname: "/", searchStr: "" }), person);
});

test("the address says what fills the window", () => {
  const urls = ["/work/", "/work/one/"];
  const full = (value: string, moves = [{ from: "/old/", to: "/work/" }]) => readAddress(urls, "/", { full: value }, moves).full;
  assert.deepEqual(
    ["work/one", "/work/one/", "old/one", "work/a b.webp", "media/clip.mp4"].map((value) => full(value)),
    ["/work/one/", "/work/one/", "/work/one/", "/work/a%20b.webp", "/media/clip.mp4"],
  );
  assert.deepEqual(
    ["", "nothing", "../work", "media/song.mp3"].map((value) => full(value)),
    [null, null, null, null],
  );
  // Never the picture of another site.
  for (const value of ["//evil.example/a.png", "https://evil.example/a.png", "\\\\evil.example/a.png"]) {
    assert.equal(new URL(full(value) ?? "", "https://site.example").origin, "https://site.example", value);
  }
  for (const url of ["/work/one/", "/work/a%20b.webp"]) {
    const address = writeAddress(urls, { open: ["/work/"], query: "", result: 0, full: url });
    const { pathname, searchParams } = new URL(address, "https://site.example");
    assert.deepEqual([pathname, readAddress(urls, pathname, Object.fromEntries(searchParams)).full], ["/work/", url]);
  }
});

test("other sites learn what a page is about, and nothing about drafts", async () => {
  const platform = await createSample();
  const get = async (path: string) => handle(platform, new Request(`https://site.example${path}`), async () => new Response("page"));
  const sitemap = await (await get("/sitemap.xml")).text();
  assert.deepEqual(
    [...sitemap.matchAll(/<loc>(.*?)<\/loc><lastmod>\d{4}-\d\d-\d\d</g)].map(([, url]) => url),
    ["/", "/work/", "/work/one/", "/work/two/"].map((url) => `https://site.example${url}`),
  );
  assert.match(await (await get("/robots.txt")).text(), /^Sitemap: https:\/\/site\.example\/sitemap\.xml$/m);

  const site = {
    ...(await loadSite(platform.db, "public")),
    origin: "https://site.example",
    features: featuresFor(new Map(), false),
    isEditing: false as const,
    viewer: null,
  };
  const { meta, links } = pageHead(site, "/work/one/");
  const property = (name: string) => meta.flatMap((each) => ("property" in each && each.property === name ? [each.content] : []));
  assert.deepEqual([property("og:title"), property("og:type"), property("og:url")], [["First & <best>"], ["article"], ["https://site.example/work/one/"]]);
  assert.ok(!links.some(({ rel }) => rel === "canonical"));
  assert.equal(pageHead({ ...site, domain: "real.example" }, "/work/").links.at(-1)?.href, "https://real.example/work/");

  const [image] = property("og:image");
  assert.equal(image, "https://site.example/api/preview/work/one.png");
  const response = await get(new URL(image as string).pathname);
  const png = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(
    [response.headers.get("content-type"), png.toString("latin1", 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)],
    ["image/png", "PNG", 1200, 630],
  );
  assert.equal((await get("/api/preview.png")).status, 200);
  for (const path of ["/api/preview/work/secret.png", "/api/preview/nothing.png", "/api/preview/feed.xml.png"])
    assert.equal((await get(path)).status, 404, path);
  const page = { ...site.nodes[0], kind: "page" as const, depth: 0, name: "game.html" };
  assert.equal(previewLines({ ...site, nodes: [page] }, "/")?.at(-1)?.icon, "code");
  assert.deepEqual(
    previewLines(site, "/work/one/")?.map(({ text }) => text),
    ["Untitled", undefined, "work/", "one", undefined, "First & <best>", "The </script> first"].map((line, at) => (at === 0 ? site.name : line)),
  );
});

test("two server caches retain public trees during draft saves and invalidate on publish", async () => {
  const { platform } = await createPlatform();
  const other = new Proxy(platform.db, {});
  const editor = person("editor");
  const note = await create(platform, editor, "cached");
  const before = await Promise.all([platform.db, other].map(async (db) => ({ db, site: await loadSite(db, "public"), draft: await loadSite(db, "drafts") })));
  await content.saveDraft(platform, editor, { id: note.id, edits: 0, text: text("next version") });
  for (const { db, site, draft } of before) {
    assert.equal(await loadSite(db, "public"), site);
    assert.notEqual(await loadSite(db, "drafts"), draft);
  }
  await content.publish(platform, editor, note.id, 1);
  for (const { db, site } of before) {
    const updated = await loadSite(db, "public");
    assert.notEqual(updated, site);
    assert.match(updated.nodes[0].html, /next version/);
  }
});
