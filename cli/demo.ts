// Only loopback and temporary storage, even when the parent shell has production credentials.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyDemo } from "./demo-content.ts";

const directory = await mkdtemp(join(tmpdir(), "tree-demo-"));
try {
  const seed = join(directory, "seed");
  await copyDemo(seed);
  const child = spawn(process.execPath, ["cli/serve.ts"], {
    stdio: "inherit",
    env: { SITE_TARGET: "node", HOST: "127.0.0.1", PORT: "0", DATA_DIR: join(directory, "data"), SEED_DIRECTORY: seed },
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => child.kill(signal));
  const [code] = await once(child, "exit");
  if (code) process.exitCode = code;
} finally {
  await rm(directory, { recursive: true, force: true });
}
