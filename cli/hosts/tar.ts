import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/** Packs these files of a folder. The names go in on their own input, because there can be too many for a command. */
export function create(directory: string, files: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Files that were deleted but not committed are still in git's list.
    const names = files.filter((file) => existsSync(path.join(directory, file)));
    // Without this, tar on a Mac adds files that only a Mac understands.
    const env = { ...process.env, COPYFILE_DISABLE: "1" };
    const child = spawn("tar", ["-czf", "-", "--null", "-T", "-"], { cwd: directory, env });
    const chunks: Buffer[] = [];
    let notes = "";
    child.stdout.on("data", (data: Buffer) => chunks.push(data));
    child.stderr.on("data", (data) => (notes += data));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(notes))));
    child.stdin.end(names.join("\0"));
  });
}
