// The database of sites on hosts that have none: Turso, or any other libSQL server.
import path from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDb } from "../../src/platform/serverless.ts";
import { ask, step } from "../ask.ts";
import { ROOT, randomSecret, readSecrets, writeSecrets } from "../config.ts";
import { call } from "./tool.ts";

async function makeWithTurso(name: string) {
  await call("turso", ["auth", "whoami"]).catch(() => call("turso", ["auth", "login"], { show: true }));
  await call("turso", ["db", "create", name], { show: true });
  const read = async (...args: string[]) => (await call("turso", ["db", ...args])).trim();
  return { DATABASE_URL: await read("show", name, "--url"), DATABASE_TOKEN: await read("tokens", "create", name) };
}

async function askForOne(name: string) {
  console.log(`
This host has no database, so the site needs one somewhere else. Turso has a free one:
  1. Make an account at https://turso.tech and create a database, for example "${name}".
     Choose a place close to where the site will run.
  2. Copy its URL, and create a token for it that can read and write.
`);
  return { DATABASE_URL: await ask("URL of the database, such as libsql://…"), DATABASE_TOKEN: await ask("Token") };
}

/** Finds or asks for the database, and makes the key that signs logins. */
export async function prepareDatabase(name: string) {
  const known = readSecrets();
  if (!known.DATABASE_URL) {
    const hasTurso = await call("turso", ["--version"]).then(
      () => true,
      () => false,
    );
    const canMake = hasTurso && /^y/i.test(await ask(`Create a new Turso database called ${name}? yes or no`, "yes"));
    const made = canMake ? await makeWithTurso(name) : await askForOne(name);
    if (!/^(libsql|https|http|wss):\/\/\S+$/.test(made.DATABASE_URL)) throw new Error("The URL has to start with libsql:// or https://");
    await mustBeOurs(made);
    writeSecrets(made);
  }
  if (!known.BETTER_AUTH_SECRET) writeSecrets({ BETTER_AUTH_SECRET: randomSecret() });
}

/** Tables of something else must not be mixed with the site's. */
async function mustBeOurs(env: Record<string, string>) {
  const rows = await createDb(env).all<{ name: string }>(sql`select name from sqlite_master where type = 'table'`);
  // Depending on the client a row is a list or an object.
  const names = rows.map((row) => (Array.isArray(row) ? row[0] : row.name) as string).filter((name) => !/^(sqlite|libsql)_/.test(name));
  if (names.length && !names.includes("__drizzle_migrations")) {
    throw new Error("This database already has something else in it. Create an empty one for the site.");
  }
}

export async function updateTables() {
  step("Updating the database");
  await migrate(createDb(readSecrets()) as never, { migrationsFolder: path.join(ROOT, "migrations") });
}
