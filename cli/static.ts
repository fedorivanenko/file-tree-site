// Writes a site as files that any web server can show, without this one behind it. Visitors can
// read, open and search everything, but nobody can log in. The site itself writes them: it runs
// here for a moment, with a copy of what is published and nothing else.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, statSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { featuresFor } from "../src/content/features.ts";
import { isFileAddress, kindOf, PAGE, urlOf } from "../src/content/paths.ts";
import { isLive } from "../src/content/store.ts";
import { findOriginal, type PublicNode } from "../src/content/tree.ts";
import { rawOf } from "../src/content/links.ts";
import { entry, moved, setting } from "../src/db/schema.ts";
import { readSettings } from "../src/db/settings.ts";
import { createDb, createFiles } from "../src/platform/node.ts";
import type { Db, Files } from "../src/platform/types.ts";
import { ROOT } from "./config.ts";

type Data = { db: Db; files: Files };

/** What visitors notice. The others are secrets, or belong to the address of the site. */
const COPIED = /^(meta\.(title|description|image)|feature:\w+)$/;

/** What is left of something that visitors can't see: a link to it must not lead to what has its address now. */
const asHidden = (id: string) => ({
  path: `.hidden/${id}`,
  url: `/.hidden/${id}/`,
  kind: "note" as const,
  source: "",
  published: false,
  updatedAt: 0,
  updatedBy: "",
});

/** Copies what visitors can see to an empty database: no drafts, no hidden texts or files, no people. */
export async function copyPublished(from: Data, to: Data) {
  const rows = await from.db.select().from(entry).where(isLive);
  // Media belong to texts, and are checked below.
  const isShown = ({ published, kind }: (typeof rows)[number]) => published || kind === "media";
  for (const row of rows) {
    const copy = isShown(row) ? { ...row, draft: null, draftBy: null, draftAt: null, removing: false, updatedBy: "" } : { id: row.id, ...asHidden(row.id) };
    await to.db.insert(entry).values(copy);
  }
  const shown = new Map(rows.filter(isShown).map((row) => [row.id, row]));
  // Links from before something moved still find it.
  for (const row of await from.db.select().from(moved)) if (shown.has(row.entryId)) await to.db.insert(moved).values(row);
  for (const row of await from.db.select().from(setting)) if (COPIED.test(row.key)) await to.db.insert(setting).values(row);
  // Other web servers would run HTML files on the address of the site. Only if visitors may run them here too.
  const hasPages = featuresFor(await readSettings(to.db), false).live;
  const unseen: string[] = [];
  for (const { id, path, kind, mime } of shown.values()) {
    if (kind !== "file" && kind !== "media") continue;
    // It can still be in a hidden folder, or in no text that is published.
    if ((PAGE.test(path) && !hasPages) || (await findOriginal(to.db, "public", rawOf({ path })))?.id !== id) {
      unseen.push(id);
      continue;
    }
    const data = await from.files.get(id);
    if (!data) throw new Error(`${path} is missing from the file storage.`);
    await to.files.put(id, await new Response(data).arrayBuffer(), mime ?? "application/octet-stream");
  }
  for (const id of unseen) await to.db.update(entry).set(asHidden(id)).where(eq(entry.id, id));
}

/** Without what the shell has, which may be the credentials of a real site. */
const CLEAN = { PATH: process.env.PATH, HOME: process.env.HOME, SITE_TARGET: "node", SITE_OUT: "dist/static" };

async function build(base: string) {
  const vite = spawn(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...CLEAN, SITE_BASE: `${base}/`, SITE_STATIC: "1" },
  });
  if ((await once(vite, "exit"))[0]) throw new Error("The build failed.");
}

async function startServer(env: Record<string, string>): Promise<[ChildProcess, string]> {
  const server = spawn(process.execPath, [path.join(ROOT, "cli/serve.ts")], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...CLEAN, HOST: "127.0.0.1", PORT: "0", ...env },
  });
  for await (const line of createInterface({ input: server.stdout })) {
    if (line.startsWith("Listening ")) return [server, new URL(line.slice(10)).origin];
  }
  throw new Error("The server stopped before it started.");
}

function readTarget(at: string) {
  const url = URL.canParse(at) ? new URL(at) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.search || url.hash)
    throw new Error(`${at} is not an address like https://example.com/ or https://name.github.io/project/`);
  return { origin: url.origin, base: url.pathname.replace(/\/+$/, "") };
}

/** Sends browsers on, where there is no server to do it. */
const redirectTo = (url: string) => {
  const safe = url.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Moved</title><meta http-equiv="refresh" content="0; url=${safe}"><link rel="canonical" href="${safe}"><a href="${safe}">Moved here</a>\n`;
};

const isText = (path: string) => ["folder", "note"].includes(kindOf(path));

/** Everything the running site has for visitors. */
async function save(out: string, local: string, { origin, base }: ReturnType<typeof readTarget>, before: string[]) {
  const assets = path.join(ROOT, CLEAN.SITE_OUT, "client");
  const ask = (address: string) => fetch(local + address, { redirect: "manual" });
  const get = async (address: string, status = 200) => {
    const response = await ask(address);
    if (response.status !== status) throw new Error(`${address} answered ${response.status}`);
    return response;
  };
  /** Pages have full addresses for other sites, which start with where they are. */
  const getText = async (address: string, status?: number) => (await (await get(address, status)).text()).replaceAll(local, origin);
  const write = async (address: string, data: string | Uint8Array) => {
    const file = path.join(out, decodeURIComponent(address), address.endsWith("/") ? "index.html" : "");
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, data, { flag: "wx" });
    } catch (error) {
      if (!["EEXIST", "EISDIR", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      throw new Error(`${decodeURIComponent(address)} can't be written, because another page or file is there. Rename one of them.`);
    }
  };

  await cp(assets, out, { recursive: true });
  // GitHub Pages would leave out files that start with _ without it.
  await write("/.nojekyll", "");
  const site = await getText("/site.json");
  await write("/site.json", site);
  await write("/sitemap.xml", await getText("/sitemap.xml"));

  const pages = ["/", ...(JSON.parse(site) as PublicNode[]).filter(({ kind }) => kind !== "file").map(({ url }) => url)];
  const files = new Set<string>();
  const others = new Set(before.filter((address) => !isFileAddress(address)));
  for (const url of pages) {
    const html = await getText(`${base}${url}`);
    await write(url, html);
    for (const [, value] of html.matchAll(/(?:href|src|content)="([^"#?]+)/g)) {
      const address = value.replaceAll("&#39;", "'").replaceAll("&amp;", "&");
      // Addresses in pages are whole. Without this, every other word would look like one.
      if (!/^(\/|https?:)/.test(address) || !URL.canParse(address, origin)) continue;
      const found = new URL(address, origin);
      if (found.origin !== origin || !found.pathname.startsWith(`${base}/`)) continue;
      const inside = found.pathname.slice(base.length);
      if (!isFileAddress(inside)) others.add(inside);
      else if (!existsSync(path.join(assets, decodeURIComponent(inside)))) files.add(inside);
    }
  }
  // Where something was before it moved, and files that only a text shows.
  const known = new Set(pages);
  for (const address of others) {
    if (known.has(address)) continue;
    // Redirects are answered before the base path counts.
    const target = (await ask(address)).headers.get("location");
    if (!target) continue;
    if (isFileAddress(target)) files.add(target);
    await write(address, redirectTo(base + target));
  }
  const missing: string[] = [];
  for (const file of new Set([...files, ...before.filter(isFileAddress)])) {
    // Files that moved are at both addresses, because a file can't send anyone on.
    const response = await fetch(local + file);
    if (response.ok)
      await write(file, file.endsWith("/feed.xml") ? (await response.text()).replaceAll(local, origin) : new Uint8Array(await response.arrayBuffer()));
    else if (files.has(file)) missing.push(decodeURIComponent(file));
  }

  // It is shown at every address that has nothing, where its scripts would look for what belongs there.
  const nothing = await getText(`${base}/there-is-nothing-here/`, 404);
  const isNeeded = (tag: string) => tag.includes("dataset.theme");
  await write(
    "/404.html",
    nothing.replace(/<script\b[^>]*>.*?<\/script>|<link rel="modulepreload"[^>]*>/gs, (tag) => (isNeeded(tag) ? tag : "")),
  );
  return { pages: pages.length, files: files.size - missing.length, missing };
}

/**
 * `source` is folders like those that `export` makes, where later ones add to the first, or
 * something that fills an empty database.
 */
export async function writeStatic(out: string, at: string, source: string[] | ((to: Data) => Promise<void>)) {
  const target = readTarget(at);
  if ((await readdir(out).catch(() => [])).length) throw new Error(`${out} is not empty.`);
  const directory = await mkdtemp(path.join(tmpdir(), "tree-static-"));
  let server: ChildProcess | undefined;
  try {
    const env = { DATA_DIR: path.join(directory, "data"), SEED_DIRECTORY: path.join(directory, "seed") };
    let before: string[] = [];
    if (Array.isArray(source)) {
      for (const folder of source) if (!existsSync(folder)) throw new Error(`There is no folder ${folder}`);
      for (const folder of source) {
        // See copyPublished. An export doesn't say whether visitors may run them.
        const filter = (file: string) => !PAGE.test(file) || statSync(file).isDirectory();
        await cp(folder, env.SEED_DIRECTORY, { recursive: true, filter });
      }
    } else {
      const db = await createDb(env);
      try {
        await migrate(db, { migrationsFolder: path.join(ROOT, "migrations") });
        await source({ db: db as unknown as Db, files: createFiles(env) });
        before = (await db.select().from(moved)).flatMap((item) => [urlOf(item.path), ...(isText(item.path) ? [] : [rawOf(item)])]);
      } finally {
        db.$client.close();
      }
    }
    await build(target.base);
    const [child, local] = await startServer(env);
    server = child;
    // Nothing is left behind if something goes wrong.
    const written = path.join(directory, "out");
    const result = await save(written, local, target, before);
    await cp(written, out, { recursive: true });
    return result;
  } finally {
    if (server && server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
}
