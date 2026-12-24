import path from "node:path";
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { normalizeEmail } from "../src/auth/password.ts";
import { createInvite } from "../src/auth/people.ts";
import { ROLES, type Role } from "../src/auth/roles.ts";
import { user } from "../src/db/schema.ts";
import { exportTo, importFrom } from "./transfer.ts";
import { ensureLocalSecret, readConfig } from "./config.ts";
import { isServer, withData } from "./data.ts";
import { firstRun } from "./first-run.ts";
import { run, wrangler } from "./run.ts";
import { addDomain, deploy, setup } from "./setup.ts";

const HELP = `pnpm site <command>

  dev                   run the site on this computer
  setup                 put it online, or repair an unfinished setup
  deploy                update the online site
  domain add <domain>   connect a domain
  invite [role]         make a link for a new owner, editor or writer
  password <email>      make a link for a new password
  export <folder>       save all notes and files to a folder
  import <folder>       load a folder; --replace moves what is there to the trash

On a server with Docker, run these inside the container:
  docker compose exec site node cli/site.ts invite editor

  --local   use the site on this computer, not the one online
            (invite, password, export, import)
  --ai      with dev: search by meaning, which needs a Cloudflare login
  --port    with dev: another port than 3000`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: "boolean", default: false },
    replace: { type: "boolean", default: false },
    ai: { type: "boolean", default: false },
    port: { type: "string", default: "3000" },
    help: { type: "boolean", short: "h", default: false },
  },
});
const [command, ...args] = positionals;

const localUrl = `http://localhost:${values.port}`;

function showLink(token: string) {
  if (isServer) return console.log(`Open this on your site. It works once, within 7 days:\n/invite#${token}`);
  const { routes, name } = readConfig();
  const origin = values.local ? localUrl : routes?.[0] ? `https://${routes[0].pattern}` : `https://<the address of ${name}>`;
  console.log(`This link works once, within 7 days:\n${origin}/invite#${token}`);
}

async function dev() {
  ensureLocalSecret();
  await wrangler("d1", "migrations", "apply", "DB", "--local");
  const token = await withData(true, firstRun);
  if (token) console.log(`\nTo edit, become the owner of this local site:\n${localUrl}/invite#${token}\n`);
  await run("vite", ["dev", "--port", values.port, "--strictPort"], { env: values.ai ? { SITE_AI: "1" } : {} });
}

function folder() {
  if (!args[0]) throw new Error(`Name the folder: pnpm site ${command} <folder>`);
  return path.resolve(process.env.INIT_CWD ?? process.cwd(), args[0]);
}

const commands: Record<string, () => Promise<unknown>> = {
  dev,
  setup,
  deploy: async () => {
    if (!readConfig().d1_databases[0].database_id) throw new Error("The site is not online yet. Run: pnpm site setup");
    console.log(`\nUpdated ${await deploy()}`);
  },
  domain: async () => {
    if (args[0] !== "add" || !args[1]) throw new Error("Write: pnpm site domain add example.com");
    await addDomain(args[1].toLowerCase());
  },
  invite: async () => {
    const role = (args[0] ?? "editor") as Role;
    if (!ROLES.includes(role)) throw new Error(`The role is one of: ${ROLES.join(", ")}`);
    showLink(await withData(values.local, ({ db }) => createInvite(db, role)));
  },
  password: async () => {
    const token = await withData(values.local, async ({ db }) => {
      const [person] = await db.select().from(user).where(eq(user.email, normalizeEmail(args[0] ?? "")));
      if (!person) throw new Error("Nobody has this email address.");
      return createInvite(db, person.role, person.id);
    });
    showLink(token);
  },
  export: async () => {
    const { entries, edited } = await withData(values.local, (data) => exportTo(data, folder()));
    console.log(`Saved ${entries} entries`);
    if (edited) console.log(`${edited} of them have unpublished edits, which were left out. Publish them to export them.`);
  },
  import: async () =>
    console.log(`Loaded ${await withData(values.local, (data) => importFrom(data, folder(), values.replace))} entries`),
};

try {
  if (values.help || !command) console.log(HELP);
  else if (!Object.hasOwn(commands, command)) throw new Error(`There is no command ${command}.\n\n${HELP}`);
  else if (isServer && ["dev", "setup", "deploy", "domain"].includes(command)) {
    throw new Error(`${command} is for your computer, not for the server.`);
  } else await commands[command]();
} catch (error) {
  console.error(`\n${(error as Error).message}`);
  process.exitCode = 1;
}
