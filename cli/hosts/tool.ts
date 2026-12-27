import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../config.ts";

type Options = { cwd?: string; input?: string | Buffer; show?: boolean };

/** Runs a program and returns what it prints. Throws with everything it said if it fails. `show` lets the person see and answer it. */
export function call(program: string, args: string[], { cwd = ROOT, input, show = false }: Options = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, stdio: show ? "inherit" : ["pipe", "pipe", "pipe"] });
    let output = "";
    let notes = "";
    child.stdout?.on("data", (data) => (output += data));
    child.stderr?.on("data", (data) => (notes += data));
    // A program that ends early closes its input. Its exit code says why.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
    child.on("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error(`${program} is not installed on this computer.`) : error),
    );
    child.on("close", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(`${notes}\n${output}`.trim() || `${program} failed`));
    });
  });
}

/** A host's own tool, downloaded when it is first needed. It runs in an empty folder, so that it finds no settings of other projects. */
export function hostTool(version: string) {
  return (args: string[], options: Options = {}) => {
    const cwd = options.cwd ?? path.join(ROOT, "dist/empty");
    mkdirSync(cwd, { recursive: true });
    return call("npx", ["--yes", version, ...args], { ...options, cwd });
  };
}

/** Logs in if that is needed. */
export async function mustLogIn(tool: ReturnType<typeof hostTool>, check: string[], login: string[]) {
  await tool(check).catch(async () => {
    await tool(login, { show: true });
    await tool(check);
  });
}

/** Reads JSON after any notes. */
export const readJson = <T>(output: string) => {
  const at = output.search(/^\s*[[{]/m);
  if (at < 0) throw new Error(`Expected an answer in JSON, but got: ${output.slice(0, 300)}`);
  return JSON.parse(output.slice(at)) as T;
};
