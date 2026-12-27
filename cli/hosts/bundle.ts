// Puts the built site in the folders that Vercel and Netlify take.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { step } from "../ask.ts";
import { ROOT } from "../config.ts";
import { run } from "../run.ts";

const CLIENT = path.join(ROOT, "dist/client");
const SERVER = path.join(ROOT, "dist/server");
/** The names of these files change with their content. */
const FOREVER = "public, max-age=31536000, immutable";

const write = (file: string, content: string | object) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
};

/** Every site has its own folder, and it is made new every time. */
async function start(name: string, target: string) {
  step(`Building ${name}`);
  await run("vite", ["build"], { quiet: true, env: { SITE_TARGET: target } });
  const directory = path.join(ROOT, "dist/hosts", name);
  rmSync(directory, { recursive: true, force: true });
  return directory;
}

const copyServer = (to: string) => {
  cpSync(SERVER, to, { recursive: true, filter: (file) => !file.endsWith(".map") });
  write(path.join(to, "package.json"), { type: "module" });
};

export async function bundleForVercel(name: string) {
  const directory = await start(name, "vercel");
  const output = path.join(directory, ".vercel/output");
  cpSync(CLIENT, path.join(output, "static"), { recursive: true });
  copyServer(path.join(output, "functions/site.func"));
  write(path.join(output, "functions/site.func/.vc-config.json"), {
    runtime: "nodejs24.x",
    handler: "server.vercel.js",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    supportsResponseStreaming: true,
  });
  write(path.join(output, "config.json"), {
    version: 3,
    routes: [
      { src: "^/assets/(.*)$", headers: { "cache-control": FOREVER }, continue: true },
      { handle: "filesystem" },
      { src: "/.*", dest: "/site" },
    ],
  });
  return directory;
}

export async function bundleForNetlify(name: string) {
  const directory = await start(name, "netlify");
  cpSync(CLIENT, path.join(directory, "static"), { recursive: true });
  write(path.join(directory, "static/_headers"), `/assets/*\n  Cache-Control: ${FOREVER}\n`);
  copyServer(path.join(directory, "functions/site"));
  write(
    path.join(directory, "functions/site/site.js"),
    'import answer from "./server.netlify.js";\nexport default (request, context) => answer(request, context);\nexport const config = { path: "/*", preferStatic: true };\n',
  );
  return directory;
}

