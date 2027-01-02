// Writes the demo as files that any web server can show, without this one behind it. Visitors can
// read, open and search everything, but nobody can log in. Used for GitHub Pages.
//   node cli/static.ts <folder> --at https://name.github.io/project/
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { isFileAddress } from "../src/content/paths.ts";
import type { PublicNode } from "../src/content/tree.ts";
import { ROOT } from "./config.ts";
import { copyDemo } from "./demo-content.ts";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { at: { type: "string" } } });
if (!positionals[0] || !values.at) throw new Error("Use: node cli/static.ts <folder> --at https://name.github.io/project/");
const out = path.resolve(positionals[0]);
const { origin, pathname } = new URL(values.at);
const base = pathname.replace(/\/$/, "");
if ((await readdir(out).catch(() => [])).length) throw new Error(`${out} is not empty.`);

/** Without what the shell has, which may be the credentials of a real site. */
const clean = { PATH: process.env.PATH, HOME: process.env.HOME, SITE_TARGET: "node" };

const build = spawn(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build"], {
  cwd: ROOT,
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...clean, SITE_BASE: `${base}/`, SITE_STATIC: "1" },
});
if ((await once(build, "exit"))[0]) throw new Error("The build failed.");

async function startServer(directory: string): Promise<[ChildProcess, string]> {
  const server = spawn(process.execPath, [path.join(ROOT, "cli/serve.ts")], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...clean, HOST: "127.0.0.1", PORT: "0", DATA_DIR: path.join(directory, "data"), SEED_DIRECTORY: path.join(directory, "seed") },
  });
  for await (const line of createInterface({ input: server.stdout })) {
    if (line.startsWith("Listening ")) return [server, new URL(line.slice(10)).origin];
  }
  throw new Error("The server stopped before it started.");
}

const directory = await mkdtemp(path.join(tmpdir(), "tree-static-"));
let server: ChildProcess | undefined;
try {
  await copyDemo(path.join(directory, "seed"));
  const [child, local] = await startServer(directory);
  server = child;

  const ask = async (address: string, status = 200) => {
    const response = await fetch(local + address, { redirect: "manual" });
    if (response.status !== status) throw new Error(`${address} answered ${response.status}`);
    return response;
  };
  /** Pages have full addresses for other sites, which start with where they are. */
  const askText = async (address: string, status?: number) => (await (await ask(address, status)).text()).replaceAll(local, origin);
  const write = async (address: string, data: string | Uint8Array) => {
    const file = path.join(out, decodeURIComponent(address), address.endsWith("/") ? "index.html" : "");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  };

  await cp(path.join(ROOT, "dist/client"), out, { recursive: true });
  const site = await askText("/site.json");
  await write("/site.json", site);
  await write("/sitemap.xml", await askText("/sitemap.xml"));

  const files = new Set<string>();
  const pages = (JSON.parse(site) as PublicNode[]).filter(({ kind }) => kind !== "file").map(({ url }) => url);
  for (const url of ["/", ...pages]) {
    const html = await askText(`${base}${url}`);
    await write(url, html);
    for (const [, address] of html.matchAll(/(?:href|src|content)="([^"#?]+)/g)) {
      if (!URL.canParse(address, origin)) continue;
      const found = new URL(address, origin);
      if (found.origin !== origin || !found.pathname.startsWith(`${base}/`)) continue;
      const file = found.pathname.slice(base.length);
      if (isFileAddress(file) && !file.startsWith("/assets/")) files.add(file);
    }
  }
  for (const file of files) await write(file, file.endsWith(".xml") ? await askText(file) : new Uint8Array(await (await ask(file)).arrayBuffer()));

  // It is shown at every address that has nothing, where its scripts would look for what belongs there.
  const missing = await askText(`${base}/there-is-nothing-here/`, 404);
  await write(
    "/404.html",
    missing.replace(/<script\b[^>]*>.*?<\/script>|<link rel="modulepreload"[^>]*>/gs, (tag) =>
      tag.includes("data-theme") || tag.includes("dataset.theme") ? tag : "",
    ),
  );
  console.log(`${pages.length + 1} pages and ${files.size} files are in ${out}`);
} finally {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  await rm(directory, { recursive: true, force: true });
}
