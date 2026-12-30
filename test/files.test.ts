import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { after, test } from "node:test";
import { saveBody, setFeature } from "../src/content/changes.ts";
import { toBlock } from "../src/content/document.ts";
import { linesOf, sizeOfPage, withRatio } from "../src/content/paths.ts";
import { addFile, addPiece, cancelUpload, finishUpload, startUpload } from "../src/content/uploads.ts";
import { blob } from "../src/db/schema.ts";
import { loadSite } from "../src/content/tree.ts";
import { createBlockFiles } from "../src/platform/files/blocks.ts";
import { createDatabaseFiles } from "../src/platform/files/database.ts";
import { createDiskFiles } from "../src/platform/files/disk.ts";
import { createS3Files } from "../src/platform/files/s3.ts";
import { type Db, type Files, PART } from "../src/platform/types.ts";
import { handle, readRange } from "../src/server/handler.ts";
import { create, createPlatform, person, publish } from "./setup.ts";

/** Enough of S3 to notice wrong addresses, orders and tags. */
async function startS3() {
  const objects = new Map<string, Buffer>();
  const uploads = new Map<string, Map<number, Buffer>>();
  const tagOf = (data: Buffer) => `"${createHash("md5").update(data).digest("hex")}"`;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "", "http://s3");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const id = url.searchParams.get("uploadId") ?? "";
    const send = (status: number, data?: Buffer | string, headers = {}) => response.writeHead(status, headers).end(data);
    if (!/^AWS4-HMAC-SHA256 Credential=key\/\d+\/auto\/s3\//.test(request.headers.authorization ?? "")) return send(403);
    if (request.method === "POST" && url.searchParams.has("uploads")) {
      uploads.set("up/1", new Map());
      return send(200, "<r><UploadId>up/1</UploadId></r>");
    }
    const parts = uploads.get(id);
    if (request.method === "PUT" && parts) {
      parts.set(Number(url.searchParams.get("partNumber")), body);
      return send(200, "", { etag: tagOf(body) });
    }
    if (request.method === "POST" && parts) {
      const listed = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>&quot;(\w+)&quot;<\/ETag>/g)];
      const found = listed.map(([, number]) => parts.get(Number(number)) as Buffer);
      if (listed.some(([, , tag], at) => tagOf(found[at]) !== `"${tag}"`)) return send(200, "<Error>InvalidPart</Error>");
      objects.set(url.pathname, Buffer.concat(found));
      return send(200, "<ok/>");
    }
    if (request.method === "DELETE") return send(objects.delete(url.pathname) || uploads.delete(id) ? 204 : 404);
    if (request.method === "PUT") return objects.set(url.pathname, body) && send(200);
    const data = objects.get(url.pathname);
    if (!data) return send(404);
    const range = /bytes=(\d+)-(\d+)/.exec(request.headers.range ?? "");
    return range ? send(206, data.subarray(Number(range[1]), Number(range[2]) + 1)) : send(200, data);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  const { port } = server.address() as { port: number };
  return createS3Files({ endpoint: `http://127.0.0.1:${port}`, bucket: "bucket", region: "auto", accessKeyId: "key", secretAccessKey: "secret" });
}

const large = Buffer.alloc(PART + 1000, "0123456789");
const buffer = (data: Uint8Array) => new Uint8Array(data).buffer;
const text = async (stream: ReadableStream | null) => (stream ? Buffer.from(await new Response(stream).arrayBuffer()) : null);

const storages: Record<string, (directory: string, db: Db) => Files | Promise<Files>> = {
  "database in blocks": (_, db) => createBlockFiles(createDatabaseFiles(db), 50_000_000),
  "s3 in blocks": async () => createBlockFiles(await startS3(), 50_000_000, 4_000_000),
  disk: (directory) => createDiskFiles(path.join(directory, "files")),
  s3: startS3,
};

for (const [name, start] of Object.entries(storages)) {
  test(`${name}: a video arrives in pieces and plays from anywhere`, async () => {
    const { platform, directory } = await createPlatform();
    platform.files = await start(directory, platform.db);
    const editor = person("editor");
    const about = { folder: "", name: "demo.mp4", type: "video/mp4", size: large.length, width: 1280, height: 720 };
    const cancelled = await startUpload(platform, editor, about);
    await assert.rejects(cancelUpload(platform, person("owner"), cancelled.id));
    await cancelUpload(platform, editor, cancelled.id);
    await assert.rejects(finishUpload(platform, editor, cancelled.id, []));
    const { id, part } = await startUpload(platform, editor, about);
    const pieces = Array.from({ length: Math.ceil(large.length / part) }, (_, at) => large.subarray(at * part, (at + 1) * part));
    await assert.rejects(addPiece(platform, person("owner"), id, 1, buffer(pieces[0])), /not finished in time/, "someone else's");
    await assert.rejects(addPiece(platform, editor, id, pieces.length, buffer(pieces[0])), /damaged/);
    await assert.rejects(finishUpload(platform, editor, id, ["1"]), /missing/);
    const tags: string[] = [];
    // In any order, and one of them twice, as after a lost answer.
    for (const at of [...pieces.keys(), 0].reverse()) tags[at] = await addPiece(platform, editor, id, at + 1, buffer(pieces[at]));
    assert.equal(await finishUpload(platform, editor, id, tags), "/demo/");
    await publish(platform, "demo.mp4");
    const [node] = (await loadSite(platform.db, "public")).nodes;
    assert.equal(node.kind, "video");
    assert.match(node.html, /<video src="\/demo.mp4"[^>]* width="1280" height="720" controls playsinline preload="none">/);

    const ask = (headers = {}) => handle(platform, new Request("https://site.example/demo.mp4", { headers }), async () => new Response("page"));
    const whole = await ask();
    assert.equal(whole.headers.get("accept-ranges"), "bytes");
    assert.ok((await text(whole.body))?.equals(large));
    const some = await ask({ range: `bytes=${PART - 2}-${PART + 2}` });
    assert.equal(some.status, 206);
    assert.equal(some.headers.get("content-range"), `bytes ${PART - 2}-${PART + 2}/${large.length}`);
    assert.ok((await text(some.body))?.equals(large.subarray(PART - 2, PART + 3)));
    assert.equal((await ask({ range: `bytes=${large.length}-` })).status, 416);

    await platform.files.delete([id]);
    assert.equal(await platform.files.get(id), null);
    if (name === "disk") assert.deepEqual(readdirSync(path.join(directory, "files")), []);
  });
}

test("in blocks: files that arrive whole, and uploads that are given up", async () => {
  const { platform } = await createPlatform();
  const store = createDatabaseFiles(platform.db);
  const files = createBlockFiles(store, 50_000_000);
  // Around the edges of a block.
  for (const size of [1, 999_999, 1_000_000, 1_000_001, 2_000_000]) {
    const data = large.subarray(3, 3 + size);
    await files.put("a", buffer(data), "video/mp4");
    assert.ok((await text(await files.get("a")))?.equals(data), String(size));
    const range = { first: Math.max(0, size - 3), last: size - 1 };
    assert.ok((await text(await files.get("a", range)))?.equals(data.subarray(range.first)), String(size));
    await files.delete(["a"]);
  }
  const upload = await files.pieces?.start("b", "video/mp4", 4_500_000);
  assert.ok(upload);
  await files.pieces?.put("b", upload, 1, buffer(large.subarray(0, files.part)));
  await files.pieces?.abort("b", upload);
  assert.deepEqual(await platform.db.select().from(blob), []);
});

test("disk: keys can't leave the folder", async () => {
  const { directory } = await createPlatform();
  const files = createDiskFiles(path.join(directory, "files"));
  await assert.rejects(async () => files.put("../outside", new ArrayBuffer(1), ""), /Bad key/);
  assert.equal(existsSync(path.join(directory, "outside")), false);
});

test("the database keeps small files and refuses large ones", async () => {
  const { platform } = await createPlatform();
  const editor = person("editor");
  const data = buffer(Buffer.from(Array.from({ length: 70_000 }, (_, at) => at % 256)));
  await addFile(platform, editor, { folder: "", name: "a.bin", type: "" }, data);
  const [{ id }] = (await loadSite(platform.db, "drafts")).nodes;
  assert.deepEqual(await text(await platform.files.get(id)), Buffer.from(data));
  assert.deepEqual(await text(await platform.files.get(id, { first: 255, last: 257 })), Buffer.from([255, 0, 1]));
  await assert.rejects(addFile(platform, editor, { folder: "", name: "b.mp4", type: "" }, buffer(large)), /up to 1 MB/);
});

test("ranges are read as browsers write them", () => {
  const read = (range: string, more = {}) => readRange(new Headers({ range, ...more }), 100, '"tag"');
  assert.deepEqual(read("bytes=0-"), { first: 0, last: 99 });
  assert.deepEqual(read("bytes=0-1"), { first: 0, last: 1 });
  assert.deepEqual(read("bytes=90-500"), { first: 90, last: 99 });
  assert.deepEqual(read("bytes=-10"), { first: 90, last: 99 });
  assert.deepEqual(read("bytes=-500"), { first: 0, last: 99 });
  for (const bad of ["bytes=100-", "bytes=5-2", "bytes=-0"]) assert.equal(read(bad), "impossible", bad);
  for (const odd of ["bytes=-", "bytes=0-1,5-6", "lines=1-2"]) assert.equal(read(odd), null, odd);
  assert.equal(read("bytes=0-1", { "if-range": '"old"' }), null);
});

/** What each part of the app may use. The platform's types are the only thing that everyone knows. */
const MAY_USE: Record<string, string[]> = {
  db: [],
  platform: ["db"],
  auth: ["db"],
  content: ["db", "auth"],
  search: ["db", "content"],
  mcp: ["db", "auth", "content", "search"],
  server: ["db", "auth", "content", "search", "mcp"],
  ui: ["server", "content", "auth"],
};

test("the parts of the app only use what they should", () => {
  const src = path.join(import.meta.dirname, "../src");
  for (const [part, allowed] of Object.entries(MAY_USE)) {
    for (const file of readdirSync(path.join(src, part), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      const from = path.join(src, part, file);
      for (const [, name] of readFileSync(from, "utf8").matchAll(/from "([^"]+)"/g)) {
        const where = `${part}/${file} uses ${name}`;
        if (part !== "platform") assert.doesNotMatch(name, /^(node:|cloudflare:|srvx|aws4fetch|@libsql)/, where);
        if (part !== "ui") assert.doesNotMatch(name, /^react/, where);
        if (!name.startsWith(".")) continue;
        const target = path.relative(src, path.resolve(path.dirname(from), name));
        const other = target.split(path.sep)[0];
        assert.ok(other === part || allowed.includes(other) || target === path.join("platform", "types.ts"), where);
      }
    }
  }
});

test("an HTML file runs shut off from the site, for whoever has the feature", async () => {
  const { platform } = await createPlatform();
  const [editor, owner] = [person("editor"), person("owner")];
  const page = buffer(Buffer.from("<script>1</script>"));
  const add = (folder: string, name: string, type = "text/html") => addFile(platform, editor, { folder, name, type }, page);
  assert.equal(await add("", "demo.html"), "/demo/");
  assert.equal(await add("media/", "My game.html", ""), "/media/My-game.html");
  await add("", "cat.txt");
  for (const name of ["demo.html", "cat.txt"]) await publish(platform, name);
  const ask = (at: string, headers = {}) => handle(platform, new Request(`https://site.example${at}`, { headers }), async () => new Response("page"));

  const off = await ask("/demo.html");
  assert.equal(off.headers.get("content-disposition"), "attachment");
  assert.equal(off.headers.get("content-type"), "application/octet-stream");

  await setFeature(platform, owner, "live", "on");
  const on = await ask("/demo.html", { "if-none-match": off.headers.get("etag") });
  assert.equal(on.status, 200, "not the answer from before");
  assert.equal(on.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(on.headers.get("content-disposition"), null);
  const policy = on.headers.get("content-security-policy") ?? "";
  assert.match(policy, /^sandbox allow-scripts; default-src 'none';/);
  assert.doesNotMatch(policy, /allow-same-origin|allow-forms|allow-top-navigation|\*/);
  assert.equal((await ask("/cat.txt")).headers.get("content-type"), "application/octet-stream", "only by its name");

  const note = await create(platform, editor, "note");
  const { _key } = toBlock("");
  await saveBody(platform, editor, { id: note.id, edits: 0, keep: false, body: [{ _type: "image", _key, src: "/demo.html#height=30", alt: "" }] });
  const { nodes } = await loadSite(platform.db, "drafts");
  const html = (at: string) => nodes.find(({ url }) => url === at)?.html ?? "";
  assert.match(html("/demo/"), /^<iframe src="\/demo.html" title="demo.html" sandbox="allow-scripts" loading="lazy" style="--lines:24"><\/iframe>$/);
  assert.match(html("/note/"), /<iframe src="\/demo.html"[^>]*--lines:30"><\/iframe><a class="live" href="\/demo.html">demo.html<\/a>/);
  assert.equal(linesOf("/a.html#height=9999"), 100);
  assert.deepEqual(sizeOfPage(withRatio("/a.html#height=30", "16:9")), ["--ratio", "16/9"]);
  for (const wrong of ["0:9", "16:0", "16", "1:2;color:red", "100:1"]) assert.deepEqual(sizeOfPage(`/a.html#ratio=${wrong}`), ["--lines", "24"]);
});

test("host adapters expose expected upload limits and parts", async () => {
  const { platform } = await createPlatform();
  const { createFiles } = await import("../src/platform/serverless.ts");
  const cloud = await import("../src/platform/cloudflare.ts");
  const s3 = { S3_BUCKET: "test", S3_ENDPOINT: "https://example.test", S3_ACCESS_KEY_ID: "key", S3_SECRET_ACCESS_KEY: "secret" };
  for (const [host, dbLimit, externalLimit] of [
    ["netlify", 19000000, 19000000],
    ["vercel", 50000000, 2000000000],
  ] as const) {
    for (const [env, limit] of [
      [{}, dbLimit],
      [s3, externalLimit],
    ] as const) {
      const files = createFiles(platform.db, env, host);
      assert.equal(files.largest, limit);
      assert.ok(files.pieces);
      assert.equal(files.part, 4000000);
    }
  }
  assert.equal(cloud.createFiles(platform.db).largest, createDatabaseFiles(platform.db).largest);
});
