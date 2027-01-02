// Builds the site for Vercel and Netlify and uses it the way they do, with a database of its
// own, and writes the demo as files. Not part of the other tests, because it writes to dist. Run: pnpm test:hosts
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { firstRun } from "../cli/first-run.ts";
import { bundleForNetlify, bundleForVercel } from "../cli/hosts/bundle.ts";
import { ROOT } from "../cli/config.ts";
import { stretch } from "../src/auth/password.ts";
import { acceptInvite, readSalt } from "../src/auth/people.ts";
import * as content from "../src/content/changes.ts";
import { addFile, finishUpload, startUpload } from "../src/content/uploads.ts";
import { entry, user } from "../src/db/schema.ts";
import { createPlatform, type Host } from "../src/platform/serverless.ts";
import { copyPublished, writeStatic } from "../cli/static.ts";
import { startLibsql } from "./libsql-server.ts";
import { create, createPlatform as createLocal, person, publish } from "./setup.ts";
import { block, link, text } from "./text.ts";

const TOKEN = "database-token";
const PASSWORD = "a long password for tests";
const EMAIL = "owner@example.com";

/** Small copies of what the hosts do around the site. */
const STARTERS: Record<Host, string> = {
  vercel: `
    import { createServer } from "node:http";
    import handler from "./site/server.vercel.js";
    const server = createServer((request, response) => {
      request.headers["x-forwarded-proto"] = "https";
      request.headers["x-forwarded-host"] = "site.example";
      request.headers["x-vercel-forwarded-for"] = "203.0.113.7";
      handler(request, response);
    }).listen(0, "127.0.0.1", () => console.log("port " + server.address().port));`,
  netlify: `
    import { createServer } from "node:http";
    globalThis.Netlify = { context: { waitUntil() {} } };
    const { default: answer, config } = await import("./site/site.js");
    if (config.path !== "/*" || !config.preferStatic) throw new Error("Wrong config");
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const result = await answer(new Request("https://site.example" + request.url, { method: request.method, headers: request.headers, body }), { ip: "203.0.113.7" });
      response.writeHead(result.status, [...result.headers].flat());
      for await (const chunk of result.body ?? []) response.write(chunk);
      response.end();
    }).listen(0, "127.0.0.1", () => console.log("port " + server.address().port));`,
};

async function start(host: Host, env: Record<string, string>) {
  const bundle = await (host === "vercel" ? bundleForVercel("test-vercel") : bundleForNetlify("test-netlify"));
  // Away from this project, so that anything missing from the bundle is noticed.
  const directory = mkdtempSync(path.join(tmpdir(), `file-tree-site-${host}-`));
  cpSync(path.join(bundle, host === "vercel" ? ".vercel/output/functions/site.func" : "functions/site"), path.join(directory, "site"), { recursive: true });
  writeFileSync(path.join(directory, "start.mjs"), STARTERS[host]);
  const child: ChildProcess = spawn("node", ["start.mjs"], { cwd: directory, env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "inherit"] });
  after(() => child.kill());
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout?.on("data", (data) => /port (\d+)/.test(String(data)) && resolve(/port (\d+)/.exec(String(data))?.[1] as string));
    child.on("exit", (code) => reject(new Error(`${host} ended with ${code}`)));
  });
  return `http://127.0.0.1:${port}`;
}

for (const host of ["vercel", "netlify"] as const) {
  test(`${host}: pages, login and large files work from the bundle alone`, async () => {
    const database = await startLibsql(TOKEN);
    after(database.close);
    const env = { DATABASE_URL: database.url, DATABASE_TOKEN: TOKEN, BETTER_AUTH_SECRET: "only for tests, but long enough 123" };
    const platform = createPlatform(env, host, () => {});
    const { db, files } = platform;
    await migrate(db as never, { migrationsFolder: path.join(ROOT, "migrations") });
    const token = await firstRun({ db, files });
    assert.ok(token);
    const password = await stretch(await readSalt(db), EMAIL, PASSWORD);
    await acceptInvite(platform, { token, name: "Owner", email: EMAIL, password });
    assert.equal(await firstRun({ db, files }), null, "nobody else can become the owner");
    const [{ id: userId }] = await db.select().from(user);

    const address = await start(host, env);
    const ask = (at: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
      fetch(address + at, { redirect: "manual", ...init, headers: { origin: "https://site.example", ...init.headers } });
    const home = await ask("/");
    assert.equal(home.status, 200);
    assert.match(await home.text(), /how-it-works/);
    assert.equal((await ask("/mcp")).status, 401);
    assert.match(await (await ask("/robots.txt")).text(), /https:\/\/site\.example\/sitemap/);
    assert.equal((await ask("/api/search?q=note")).status, 200);
    assert.equal((await ask("/api/preview.png")).headers.get("content-type"), "image/png");

    const logIn = (secret: string) =>
      ask("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: EMAIL, password: secret }),
      });
    assert.equal((await logIn("0".repeat(64))).status, 401);
    const login = await logIn(password);
    assert.equal(login.status, 200, await login.clone().text());
    const cookie = login.headers
      .getSetCookie()
      .map((each) => each.split(";")[0])
      .join("; ");
    assert.match(cookie, /session_token/);

    const video = Buffer.alloc(9_000_001, "0123456789");
    const owner = { id: userId, name: "Owner", email: EMAIL, role: "owner" } as const;
    const { id, part } = await startUpload(platform, owner, { folder: "", name: "demo.mp4", type: "video/mp4", size: video.length });
    assert.ok(part <= 4_000_000, "Vercel takes 4.5 MB");
    const tags: string[] = [];
    for (let at = 0; at < video.length; at += part) {
      const sent = await ask(`/api/upload/${id}/${tags.length + 1}`, { method: "PUT", headers: { cookie }, body: video.subarray(at, at + part) });
      assert.equal(sent.status, 200, await sent.clone().text());
      tags.push(await sent.text());
    }
    assert.equal((await ask(`/api/upload/${id}/1`, { method: "PUT", body: video.subarray(0, part) })).status, 401);
    await finishUpload(platform, owner, id, tags);
    assert.notEqual((await ask("/demo.mp4")).status, 200, "a draft at first");
    await content.publish(platform, owner, id, 0);
    const whole = await ask("/demo.mp4");
    assert.ok(Buffer.from(await whole.arrayBuffer()).equals(video));
    const some = await ask("/demo.mp4", { headers: { range: "bytes=3999998-4000002" } });
    assert.equal(some.status, 206);
    assert.ok(Buffer.from(await some.arrayBuffer()).equals(video.subarray(3_999_998, 4_000_003)));
  });
}

test("the demo as files: every link leads to one of them, below its address", () => {
  const out = mkdtempSync(path.join(tmpdir(), "file-tree-site-static-"));
  after(() => rmSync(out, { recursive: true, force: true }));
  execFileSync("node", ["cli/site.ts", "static", out, "--from", "content", "--from", "demo", "--at", "https://name.example/project/"], {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "inherit"],
  });
  const files = readdirSync(out, { recursive: true, encoding: "utf8" });
  const pages = files.filter((file) => file.endsWith(".html"));
  for (const name of ["index.html", "404.html", "listening/index.html", "life.mp4", "media/clip.mp3", "feed.xml", "api/preview.png"])
    assert.ok(files.includes(path.normalize(name)), name);
  for (const page of pages) {
    const html = readFileSync(path.join(out, page), "utf8");
    assert.doesNotMatch(html, /127\.0\.0\.1/, page);
    for (const [, address] of html.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) {
      assert.ok(address.startsWith("/project/"), `${address} in ${page}`);
      const file = path.join(out, decodeURIComponent(address.slice("/project".length)), address.endsWith("/") ? "index.html" : "");
      assert.ok(existsSync(file), `${address} in ${page}`);
    }
  }
  const nodes = JSON.parse(readFileSync(path.join(out, "site.json"), "utf8")) as { url: string; passages: string[] }[];
  // What search looks through.
  assert.match(nodes.find(({ url }) => url === "/listening/")?.passages.join() ?? "", /A sound inside a note/);
});

test("a site as files: what visitors see and its settings, nothing else", async () => {
  const { platform } = await createLocal();
  const { db } = platform;
  const editor = person("editor");
  const bytes = (data: string) => new TextEncoder().encode(data).buffer;
  const save = async (path: string, ...lines: Parameters<typeof block>[0][]) => {
    const [{ id, edits }] = await db.select().from(entry).where(eq(entry.path, path));
    await content.saveDraft(platform, editor, { id, edits, text: text(lines.map((line) => block(line))) });
    return id;
  };
  for (const path of ["open/", "open/note", "closed/", "closed/inside", "draft", "taken"]) await create(platform, editor, path);
  for (const [folder, name] of [
    ["open/", "shown.pdf"],
    ["closed/", "buried.pdf"],
    ["open/", "waiting.pdf"],
  ])
    await addFile(platform, editor, { folder, name, type: "application/pdf" }, bytes(`data of ${name}`));
  await save("closed/inside", ["PRIVATE buried"]);
  await save("draft", ["PRIVATE draft"]);
  await save("open/note", ["Public words ", link("one", "/draft"), link("two", "/taken"), link("three", "/open/shown.pdf"), link("four", "/gone.pdf")]);
  for (const path of ["open/", "open/note", "open/shown.pdf", "closed/inside", "closed/buried.pdf"]) await publish(platform, path);
  const id = await save("open/note", ["PRIVATE edit"]);
  await content.rename(platform, editor, id, "renamed");
  // Something public now has the address of something hidden.
  const [hidden] = await db.select().from(entry).where(eq(entry.path, "taken"));
  await content.rename(platform, editor, hidden.id, "elsewhere");
  const [pdf] = await db.select().from(entry).where(eq(entry.path, "open/shown.pdf"));
  await content.rename(platform, editor, pdf.id, "named.pdf");
  await create(platform, editor, "taken");
  await publish(platform, "taken");
  const owner = person("owner");
  await content.setSiteMetadata(platform, owner, { title: "My own title", description: "About it", image: "" });
  await content.setDomain(platform, owner, "old.example");
  await content.setFeature(platform, owner, "theme", "off");

  const out = mkdtempSync(path.join(tmpdir(), "file-tree-site-static-"));
  after(() => rmSync(out, { recursive: true, force: true }));
  const { missing } = await writeStatic(out, "https://new.example/below/", (to) => copyPublished(platform, to));
  assert.deepEqual(missing, []);
  const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
  for (const file of files) {
    const at = path.join(file.parentPath, file.name);
    assert.doesNotMatch(at, /closed|inside|buried|draft|waiting|elsewhere|hidden/);
    if (!at.includes(`${path.sep}assets${path.sep}`))
      assert.doesNotMatch(readFileSync(at, "latin1"), /PRIVATE|buried|waiting|elsewhere|old\.example|127\.0\.0\.1/, at);
  }
  const read = (name: string) => readFileSync(path.join(out, name), "utf8");
  const page = read("open/renamed/index.html");
  assert.match(page, /Public words/);
  assert.match(page, /href="\/below\/open\/named\.pdf"/);
  const [note] = (JSON.parse(read("site.json")) as { url: string; html: string }[]).filter(({ url }) => url === "/open/renamed/");
  assert.doesNotMatch(note.html, /href="[^"]*(draft|taken|elsewhere|gone)/, "links to what is hidden lead nowhere");
  for (const name of ["named", "shown"]) assert.equal(read(`open/${name}.pdf`), "data of shown.pdf", "at its old address too");
  assert.match(read("open/note/index.html"), /url=\/below\/open\/renamed\//, "the old address sends people on");
  assert.match(read("index.html"), /<title>My own title/);
  assert.match(read("index.html"), /https:\/\/new\.example\/below\//);
});
