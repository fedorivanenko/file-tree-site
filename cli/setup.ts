// Puts a site online on Cloudflare. Every step first looks at what is there, so it can be
// run again after something went wrong.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ask, step } from "./ask.ts";
import { type Config, ROOT, randomSecret, readConfig, readSite, wranglerConfig, writeSite } from "./config.ts";
import { withData } from "./data.ts";
import { firstRun } from "./first-run.ts";
import type { Host } from "./hosts/types.ts";
import { parseJson, run, wrangler } from "./run.ts";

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

async function mustBeFree(name: string) {
  if (await exists("deployments", "list", "--name", name)) {
    throw new Error(
      `This account already has something called ${name}. Run setup again with another name. If it is your site, copy its sites/${name}.jsonc from the computer that made it.`,
    );
  }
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
  writeSite({ database_id: made.uuid });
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
async function deploy({ withSecret = false } = {}) {
  const { name, account_id, d1_databases } = readConfig();
  const [{ database_id }] = d1_databases;
  if (!account_id || !database_id) throw new Error(`${name} is not online yet. Run: pnpm site setup --site ${name}`);
  step(`Building ${name}`);
  await run("vite", ["build"], { quiet: true, env: { SITE_TARGET: "cloudflare", SITE_CONFIG: wranglerConfig() } });
  // Every site is built in the same folder.
  const built = path.join(ROOT, "dist/server/wrangler.json");
  const mustBeThisSite = () => {
    const found = JSON.parse(readFileSync(built, "utf8")) as Config;
    if (found.name !== name || found.account_id !== account_id || found.d1_databases[0].database_id !== database_id) {
      throw new Error("Another site was built at the same time. Deploy one after the other.");
    }
  };
  mustBeThisSite();
  step("Updating the database");
  await wrangler("d1", "migrations", "apply", "DB", "--remote");
  step("Uploading");
  const secrets = path.join(ROOT, ".wrangler/secrets.json");
  try {
    if (withSecret) writeFileSync(secrets, JSON.stringify({ BETTER_AUTH_SECRET: randomSecret() }), { mode: 0o600 });
    mustBeThisSite();
    const args = ["deploy", "--config", built, ...(withSecret ? ["--secrets-file", secrets] : [])];
    const output = await run("wrangler", args, { quiet: true });
    return /https:\/\/\S+\.workers\.dev/.exec(output)?.[0] ?? "";
  } finally {
    rmSync(secrets, { force: true });
  }
}

async function setup(name: string) {
  const { database_id, bucket } = readSite();
  const isNew = !database_id;
  const account = await chooseAccount();
  // Until the site has its own settings, this tells Wrangler where to look.
  process.env.CLOUDFLARE_ACCOUNT_ID = account.id;
  if (isNew) await mustBeFree(name);
  console.log("\nVideos and files over 1 MB need R2, Cloudflare's file storage. It is free up to 10 GB, but asks for a card.");
  const hasBucket = /^y/i.test(await ask("Do you want videos and large files? yes or no", isNew || bucket ? "yes" : "no"));
  // Files in the bucket would disappear from the site.
  if (!isNew && bucket && !hasBucket) throw new Error("This site already uses R2. To stop, export it and import it into a new one.");
  const answer = await ask(`Put "${name}" online in the account "${account.name}"? Type yes`);
  if (answer !== "yes") return null;
  const files = hasBucket ? (bucket ?? name) : undefined;
  writeSite({ account_id: account.id, bucket: files });

  step("Creating what the site needs");
  if (files) await createBucket(files);
  await createDatabase();
  // A new key logs everyone out, so it is only made when there is none.
  const hasSecret = await exists("deployments", "list", "--name", name).then(
    async (online) => online && /BETTER_AUTH_SECRET/.test(await wrangler("secret", "list", "--name", name)),
  );
  writeSite({ address: await deploy({ withSecret: !hasSecret }) });
  return withData(false, firstRun);
}

async function addDomain(_: string, domain: string) {
  const { domains } = readSite();
  if (!domains?.includes(domain)) writeSite({ domains: [...(domains ?? []), domain] });
  try {
    await deploy();
  } catch (error) {
    writeSite({ domains });
    throw new Error(`${(error as Error).message}\n\n${domain} was not connected. It has to be added to the same Cloudflare account first (dashboard, Add a domain).`);
  }
  return "";
}

export const onCloudflare: Host = {
  label: "Cloudflare, free for most sites (recommended)",
  setup,
  deploy: () => deploy(),
  addDomain,
};
