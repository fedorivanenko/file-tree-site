// Puts the site online. Every step first looks at what is there, so it can be
// run again after something went wrong.
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { ROOT, randomSecret, readConfig, writeConfig } from "./config.ts";
import { withData } from "./data.ts";
import { firstRun } from "./first-run.ts";
import { parseJson, run, wrangler } from "./run.ts";

const step = (text: string) => console.log(`\n${text}`);

async function ask(question: string, fallback = "") {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(`${question}${fallback ? ` (${fallback})` : ""}: `)).trim() || fallback;
  } finally {
    prompt.close();
  }
}

type Account = { id: string; name: string };

async function chooseAccount(): Promise<Account> {
  const read = async () => parseJson<{ accounts: Account[] }>(await wrangler("whoami", "--json")).accounts;
  const accounts = await read().catch(async () => {
    await run("wrangler", ["login"]);
    return read();
  });
  const known = accounts.find(({ id }) => id === readConfig().account_id);
  if (known) return known;
  accounts.forEach(({ name }, at) => console.log(`  ${at + 1}. ${name}`));
  const chosen = accounts[Number(await ask("Which Cloudflare account?", "1")) - 1];
  if (!chosen) throw new Error("There is no such account.");
  return chosen;
}

const exists = (...args: string[]) =>
  wrangler(...args).then(
    () => true,
    (error: Error) => {
      if (/not found|does not exist|10007|10006/i.test(error.message)) return false;
      throw error;
    },
  );

async function chooseName() {
  const { name } = readConfig();
  const chosen = await ask("Name of the site, also used in its free address", name);
  if (!/^[a-z\d]([a-z\d-]{0,52}[a-z\d])?$/.test(chosen)) throw new Error("Use small letters, numbers and dashes.");
  if (await exists("deployments", "list", "--name", chosen)) {
    throw new Error(`This account already has something called ${chosen}. Run setup again with another name.`);
  }
  return chosen;
}

async function createDatabase() {
  const { database_name: name, database_id: known } = readConfig().d1_databases[0];
  if (known) return;
  const find = async () =>
    parseJson<{ name: string; uuid: string }[]>(await wrangler("d1", "list", "--json")).find((each) => each.name === name);
  if (await find()) throw new Error(`This account already has a database called ${name}. Rename or delete it first.`);
  await wrangler("d1", "create", name);
  const made = await find();
  if (!made) throw new Error("The database was not created.");
  writeConfig([[["d1_databases", 0, "database_id"], made.uuid]]);
}

async function createBucket(name: string) {
  try {
    if (!(await exists("r2", "bucket", "info", name))) await wrangler("r2", "bucket", "create", name);
  } catch (error) {
    if (!/10042|enable R2/i.test((error as Error).message)) throw error;
    throw new Error(
      "R2 is not turned on in this account. Turn it on in the dashboard under R2, or answer no to videos and large files. Then run setup again.",
    );
  }
}

/** Updates the tables and the code. Returns the free address. */
export async function deploy({ withSecret = false } = {}) {
  step("Building");
  await run("vite", ["build"], { quiet: true });
  step("Updating the database");
  await wrangler("d1", "migrations", "apply", "DB", "--remote");
  step("Uploading");
  const secrets = path.join(ROOT, ".wrangler/secrets.json");
  try {
    if (withSecret) writeFileSync(secrets, JSON.stringify({ BETTER_AUTH_SECRET: randomSecret() }), { mode: 0o600 });
    const output = await wrangler("deploy", ...(withSecret ? ["--secrets-file", secrets] : []));
    return /https:\/\/\S+\.workers\.dev/.exec(output)?.[0] ?? "";
  } finally {
    rmSync(secrets, { force: true });
  }
}

export async function setup() {
  const isNew = !readConfig().d1_databases[0].database_id;
  const account = await chooseAccount();
  const name = isNew ? await chooseName() : readConfig().name;
  console.log("\nVideos and files over 1 MB need R2, Cloudflare's file storage. It is free up to 10 GB, but asks for a card.");
  const hadBucket = Boolean(readConfig().r2_buckets?.length);
  const hasBucket = /^y/i.test(await ask("Do you want videos and large files? yes or no", hadBucket ? "yes" : "no"));
  // Files in the bucket would disappear from the site.
  if (!isNew && hadBucket && !hasBucket) throw new Error("This site already uses R2. To stop, export it and import it into a new one.");
  const answer = await ask(`Put "${name}" online in the account "${account.name}"? Type yes`);
  if (answer !== "yes") return console.log("Nothing was changed.");
  writeConfig([
    [["account_id"], account.id],
    [["name"], name],
    [["d1_databases", 0, "database_name"], name],
    [["r2_buckets"], hasBucket ? [{ binding: "FILES", bucket_name: name }] : undefined],
  ]);

  step("Creating what the site needs");
  if (hasBucket) await createBucket(name);
  await createDatabase();
  // A new key logs everyone out, so it is only made when there is none.
  const hasSecret = await exists("deployments", "list", "--name", name).then(
    async (online) => online && /BETTER_AUTH_SECRET/.test(await wrangler("secret", "list", "--name", name)),
  );
  const url = await deploy({ withSecret: !hasSecret });

  const token = await withData(false, firstRun);
  if (!token) return console.log(`\nThe site is online: ${url}`);
  console.log(`\nThe site is online. Open this link to become its owner. It works once, within 7 days:\n${url}/invite#${token}`);
}

export async function addDomain(domain: string) {
  if (!/^([a-z\d-]+\.)+[a-z]{2,}$/.test(domain)) throw new Error("Write the domain like example.com");
  const { routes = [] } = readConfig();
  if (!routes.some(({ pattern }) => pattern === domain)) {
    writeConfig([[["routes"], [...routes, { pattern: domain, custom_domain: true }]]]);
  }
  try {
    await deploy();
  } catch (error) {
    writeConfig([[["routes"], routes.length ? routes : undefined]]);
    throw new Error(`${(error as Error).message}\n\n${domain} was not connected. It has to be added to the same Cloudflare account first (dashboard, Add a domain).`);
  }
  console.log(`\nConnected: https://${domain}\nA new domain can take a few minutes to work.`);
}
