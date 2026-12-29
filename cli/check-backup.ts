// Validate an export in an isolated database. This command never opens the selected site.
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDb, createFiles } from "../src/platform/node.ts";
import type { Db } from "../src/platform/types.ts";
import { exportTo, importFrom } from "./transfer.ts";
import { ROOT } from "./config.ts";

export async function checkBackup(folder: string) {
  const directory = await mkdtemp(join(tmpdir(), "tree-restore-"));
  const env = { DATA_DIR: directory };
  const db = await createDb(env);
  try {
    await migrate(db, { migrationsFolder: join(ROOT, "migrations") });
    const data = { db: db as unknown as Db, files: createFiles(env) };
    const entries = await importFrom(data, folder, false);
    const output = join(directory, "export");
    await exportTo(data, output);
    const files = async (path: string) =>
      (await readdir(path, { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name).slice(path.length + 1))
        .sort();
    const expected = await files(folder);
    if (!expected.length || JSON.stringify(expected) !== JSON.stringify(await files(output)))
      throw new Error("Restored file list differs. Use a fresh site export.");
    for (const path of expected)
      if (!(await readFile(join(folder, path))).equals(await readFile(join(output, path)))) throw new Error("Restored content differs in " + path);
    console.log("Verified " + entries + " entries by restoring and re-exporting them.");
  } finally {
    db.$client.close();
    await rm(directory, { recursive: true, force: true });
  }
}
