import { spawn } from "node:child_process";
import path from "node:path";
import { ROOT, wranglerConfig } from "./config.ts";

type Options = { quiet?: boolean; input?: string; env?: Record<string, string> };

/** Runs a tool of this project. Throws with its output if it fails. */
export function run(tool: string, args: string[], { quiet = false, input, env }: Options = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(ROOT, "node_modules/.bin", tool), args, {
      cwd: ROOT,
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true", ...env },
      stdio: quiet || input !== undefined ? ["pipe", "pipe", "pipe"] : "inherit",
    });
    let output = "";
    child.stdout?.on("data", (data) => (output += data));
    child.stderr?.on("data", (data) => (output += data));
    child.stdin?.end(input);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(output.trim() || `${tool} ${args[0]} failed`));
    });
  });
}

/** For the account, the database and files. Always names the settings, so it can't take those of another site. */
export const wrangler = (...args: string[]) => run("wrangler", [...args, "--config", wranglerConfig()], { quiet: true });

/** Cloudflare's newer tool, which uploads what Vite built. It gets Wrangler's login, so one is enough. */
export async function cf(settings: Record<string, string>, ...args: string[]) {
  const { CLOUDFLARE_API_TOKEN, CLOUDFLARE_API_KEY } = process.env;
  const env = { ...settings };
  if (!CLOUDFLARE_API_TOKEN && !CLOUDFLARE_API_KEY) {
    env.CLOUDFLARE_API_TOKEN = parseJson<{ token: string }>(await wrangler("auth", "token", "--json")).token;
  }
  return run("cf", args, { quiet: true, env });
}

/** Wrangler can print notes before its JSON. */
export const parseJson = <T>(output: string) => JSON.parse(output.slice(output.search(/^[[{]/m))) as T;
