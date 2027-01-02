import { doctor, verify } from "./doctor.ts";
import path from "node:path";
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { normalizeEmail } from "../src/auth/password.ts";
import { createInvite } from "../src/auth/people.ts";
import { ROLES, type Role } from "../src/auth/roles.ts";
import { user } from "../src/db/schema.ts";
import { exportTo, importFrom } from "./transfer.ts";
import { ask, choose } from "./ask.ts";
import { checkName, describeSites, ensureLocalSecret, type HostName, listSites, LOCAL_STATE, readSite, useSite, writeSite } from "./config.ts";
import { isServer, withData } from "./data.ts";
import { firstRun } from "./first-run.ts";
import { run, wrangler } from "./run.ts";
import { HOSTS } from "./hosts/index.ts";
import { checkDomain, findToken } from "./hosts/text.ts";

const HELP = `pnpm site <command>

  dev                   run the site on this computer
  check-backup <folder> restore an export in temporary storage and compare bytes
  doctor                check configuration and database (--local or --site)
  verify                check the deployed public page (--site)
  sites                 list your online sites
  setup                 put a site online, or repair an unfinished setup
  deploy                update an online site
  domain add <domain>   connect a domain
  invite [role]         make a link for a new owner, editor or writer
  password <email>      make a link for a new password
  export <folder>       save all notes and files to a folder
  import <folder>       load a folder; --replace moves what is there to the trash
  static <folder>       write what is published as files for any web server,
                        to show at the address after --at

On a server with Docker, run these inside the container:
  docker compose exec site node cli/site.ts invite editor

  --site    which online site, by its name in the folder sites
  --on      with setup: cloudflare, vercel, netlify, railway or vps
  --all     with deploy: every site in that folder, one after the other
  --local   use the site on this computer, not one online
            (invite, password, export, import, static)
  --at      with static: the address it will have, like https://example.com/
  --from    with static: a folder from export, in place of a site
  --ai      with dev: search by meaning, which needs a Cloudflare login
  --port    with dev: another port than 3000`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    site: { type: "string" },
    on: { type: "string" },
    all: { type: "boolean", default: false },
    local: { type: "boolean", default: false },
    replace: { type: "boolean", default: false },
    ai: { type: "boolean", default: false },
    at: { type: "string" },
    from: { type: "string", multiple: true },
    port: { type: "string", default: "3000" },
    help: { type: "boolean", short: "h", default: false },
  },
});
const [command, ...args] = positionals;

const localUrl = `http://localhost:${values.port}`;

function showLink(token: string) {
  if (isServer) return console.log(`Open this on your site. It works once, within 7 days:\n/invite#${token}`);
  const { domains, address } = values.local ? {} : readSite();
  const origin = values.local ? localUrl : domains?.[0] ? `https://${domains[0]}` : (address ?? "https://<the address of the site>");
  console.log(`This link works once, within 7 days:\n${origin}/invite#${token}`);
}

const isHost = (name: string): name is HostName => Object.hasOwn(HOSTS, name);

/** The host of the chosen site. */
function hostOf() {
  const { host = "cloudflare" } = readSite();
  if (!isHost(host)) throw new Error(`There is no host called ${host}. Choose one of: ${Object.keys(HOSTS).join(", ")}`);
  return HOSTS[host];
}

async function setup() {
  const name = checkName(values.site ?? (await ask("Name of the site, also used in its free address")));
  if (values.on !== undefined && !isHost(values.on)) throw new Error(`--on is one of: ${Object.keys(HOSTS).join(", ")}`);
  const isNew = !listSites().includes(name);
  useSite(name, { isNew });
  const known = isNew ? undefined : (readSite().host ?? "cloudflare");
  if (known && values.on && known !== values.on) throw new Error(`${name} is on ${known} already. Use another name for one on ${values.on}.`);
  const names = Object.keys(HOSTS) as HostName[];
  const host = known ?? values.on ?? (await choose("Where should it run?", names, (each) => `${each}: ${HOSTS[each].label}`));
  if (isNew) writeSite({ host: host as HostName });
  const token = await hostOf().setup(name);
  const { domains, address } = readSite();
  const origin = domains?.[0] ? `https://${domains[0]}` : address;
  if (!origin) return console.log("Nothing was put online.");
  console.log(`\nThe site is online: ${origin}`);
  if (token) console.log(`Open this link to become its owner. It works once, within 7 days:\n${origin}/invite#${token}`);
}

/** Runs a command here, or where the data is if it can't be reached from here. */
async function makeLink(args: string[], here: () => Promise<string>) {
  const { remote } = values.local || isServer ? {} : (hostOf() as { remote?: (name: string, args: string[]) => Promise<string> });
  if (!remote) return showLink(await here());
  const token = findToken(await remote(values.site as string, args));
  if (!token) throw new Error("The server did not answer with a link.");
  showLink(token);
}

async function updateSite(name: string) {
  const address = await hostOf().deploy(name);
  if (address) writeSite({ address });
  console.log(`\nUpdated ${address || name}`);
}

function mustReachData() {
  if (!values.local && !isServer && "remote" in hostOf()) {
    throw new Error(`${command} does not work from here with this host yet. Run it on the server, inside the container.`);
  }
}

async function dev() {
  ensureLocalSecret();
  await wrangler("d1", "migrations", "apply", "DB", "--local", "--persist-to", LOCAL_STATE);
  const token = await withData(true, firstRun);
  if (token) console.log(`\nTo edit, become the owner of this local site:\n${localUrl}/invite#${token}\n`);
  await run("vite", ["dev", "--port", values.port, "--strictPort"], { env: values.ai ? { SITE_AI: "1" } : {} });
}

const fromHere = (name: string) => path.resolve(process.env.INIT_CWD ?? process.cwd(), name);

function folder() {
  if (!args[0]) throw new Error(`Name the folder: pnpm site ${command} <folder>`);
  return fromHere(args[0]);
}

/** Commands for an online site never guess which one. */
function chooseSite() {
  const isOnline = ["deploy", "domain", "verify"].includes(command);
  const canBeLocal = ["invite", "password", "export", "import", "static", "doctor"].includes(command);
  if (values.on !== undefined && command !== "setup") throw new Error("--on only works with setup.");
  if (values.all && command !== "deploy") throw new Error("--all only works with deploy.");
  if (values.local && !canBeLocal) throw new Error(`--local does not work with ${command}.`);
  if ((values.at !== undefined || values.from) && command !== "static") throw new Error("--at and --from only work with static.");
  if (values.from) {
    if (values.site !== undefined || values.local) throw new Error("Choose --from, --site or --local, not several.");
    return;
  }
  if (values.site !== undefined) {
    if (isServer) throw new Error("--site is for your computer, not for the server.");
    if (values.local) throw new Error("Choose --site or --local, not both.");
    if (values.all) throw new Error("Choose --site or --all, not both.");
    if (command === "setup") return;
    if (!isOnline && !canBeLocal) throw new Error(`--site does not work with ${command}.`);
    return useSite(values.site);
  }
  if (isServer || values.local || values.all || !(isOnline || canBeLocal)) return;
  throw new Error(`Say which site: add --site <name>${canBeLocal ? ", or --local" : ""}.\n${describeSites()}`);
}

async function deployAll() {
  const names = listSites();
  if (!names.length) throw new Error(describeSites());
  const done: string[] = [];
  for (const name of names) {
    try {
      useSite(name);
      await updateSite(name);
      done.push(name);
    } catch (error) {
      const left = names.slice(done.length + 1);
      throw new Error(`${(error as Error).message}\n\n${name} failed. Updated: ${done.join(", ") || "none"}. Not tried: ${left.join(", ") || "none"}.`);
    }
  }
}

const commands: Record<string, () => Promise<unknown>> = {
  dev,
  "check-backup": async () => {
    const { checkBackup } = await import("./check-backup.ts");
    await checkBackup(folder());
  },
  doctor: async () => {
    if (values.site) {
      const host = hostOf();
      if ("remote" in host && host.remote) {
        console.log(await host.remote(values.site, ["doctor"]));
        return;
      }
    }
    await doctor(values.local);
  },
  verify: async () => {
    const site = readSite();
    const address = site.domains?.[0] ? "https://" + site.domains[0] : site.address;
    if (!address) throw new Error("No address configured. Run site setup.");
    await verify(address);
  },
  sites: async () => console.log(describeSites()),
  setup,
  deploy: async () => {
    if (values.all) return deployAll();
    await updateSite(values.site as string);
  },
  domain: async () => {
    if (args[0] !== "add" || !args[1]) throw new Error("Write: pnpm site domain add example.com");
    const domain = checkDomain(args[1].toLowerCase());
    const next = await hostOf().addDomain(values.site as string, domain);
    if (!readSite().domains?.includes(domain)) writeSite({ domains: [...(readSite().domains ?? []), domain] });
    console.log(`\nConnected: https://${domain}\nA new domain can take a while to work.${next ? `\n${next.trim()}` : ""}`);
  },
  invite: async () => {
    const role = (args[0] ?? "editor") as Role;
    if (!ROLES.includes(role)) throw new Error(`The role is one of: ${ROLES.join(", ")}`);
    await makeLink(["invite", role], () => withData(values.local, ({ db }) => createInvite(db, role)));
  },
  password: async () => {
    const find = () =>
      withData(values.local, async ({ db }) => {
        const [person] = await db
          .select()
          .from(user)
          .where(eq(user.email, normalizeEmail(args[0] ?? "")));
        if (!person) throw new Error("Nobody has this email address.");
        return createInvite(db, person.role, person.id);
      });
    await makeLink(["password", args[0] ?? ""], find);
  },
  export: async () => {
    mustReachData();
    const { entries, edited } = await withData(values.local, (data) => exportTo(data, folder()));
    console.log(`Saved ${entries} entries`);
    if (edited) console.log(`${edited} of them have unpublished edits, which were left out. Publish them to export them.`);
  },
  static: async () => {
    const { at, from } = values;
    if (!at) throw new Error("Say which address it will have: add --at https://example.com/");
    const out = folder();
    const { copyPublished, writeStatic } = await import("./static.ts");
    if (!from) mustReachData();
    const { pages, files, missing } = await writeStatic(out, at, from ? from.map(fromHere) : (to) => withData(values.local, (data) => copyPublished(data, to)));
    console.log(`Wrote ${pages} pages and ${files} files for ${at}`);
    if (missing.length) console.log(`Some texts link to files that are not there:\n  ${missing.join("\n  ")}`);
  },
  import: async () => {
    mustReachData();
    console.log(`Loaded ${await withData(values.local, (data) => importFrom(data, folder(), values.replace))} entries`);
  },
};

try {
  if (values.help || !command) console.log(HELP);
  else if (!Object.hasOwn(commands, command)) throw new Error(`There is no command ${command}.\n\n${HELP}`);
  else if (isServer && ["dev", "sites", "setup", "deploy", "domain", "static"].includes(command)) {
    throw new Error(`${command} is for your computer, not for the server.`);
  } else {
    chooseSite();
    await commands[command]();
  }
} catch (error) {
  console.error(`\n${(error as Error).message}`);
  process.exitCode = 1;
}
