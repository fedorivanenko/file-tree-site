import { agree, choose, step } from "../ask.ts";
import { readSecrets, readSite, writeSite } from "../config.ts";
import { withData } from "../data.ts";
import { firstRun } from "../first-run.ts";
import { bundleForVercel } from "./bundle.ts";
import { prepareDatabase, updateTables } from "./database.ts";
import { hostTool, mustLogIn, readJson } from "./tool.ts";
import type { Host } from "./types.ts";

const vercel = hostTool("vercel@69.10.0");
const inTeam = (...args: string[]) => {
  const { team } = readSite();
  return [...args, "--non-interactive", ...(team ? ["--scope", team] : [])];
};

type Team = { slug: string; name?: string };

async function chooseTeam() {
  const found = readJson<{ teams?: Team[] } | Team[]>(await vercel(["teams", "list", "--json", "--non-interactive"]));
  const teams = Array.isArray(found) ? found : (found.teams ?? []);
  if (teams.length) writeSite({ team: (await choose("Which Vercel team?", teams, ({ name, slug }) => name ?? slug)).slug });
}

/** Vercel gives the project another address if its name is taken by someone else. */
async function findAddress(name: string) {
  const found = await vercel(inTeam("api", `/v9/projects/${name}/domains`)).then(
    (output) => readJson<{ domains?: { name: string }[] }>(output).domains ?? [],
    () => [],
  );
  return `https://${found.find((each) => each.name.endsWith(".vercel.app"))?.name ?? `${name}.vercel.app`}`;
}

async function deploy(name: string) {
  const directory = await bundleForVercel(name);
  await updateTables();
  step("Uploading");
  await vercel(inTeam("deploy", "--prebuilt", "--prod", "--yes", "--project", name), { cwd: directory });
  return findAddress(name);
}

export const onVercel: Host = {
  label: "Vercel, with a free Turso database",
  deploy,
  async setup(name) {
    await mustLogIn(vercel, ["whoami", "--non-interactive"], ["login"]);
    if (!readSite().team) await chooseTeam();
    await prepareDatabase(name);
    if (!(await agree(`Put "${name}" online on Vercel?`))) return null;
    if (!readSite().created) {
      await vercel(inTeam("project", "create", name));
      writeSite({ created: true });
    }
    const secrets = Object.entries(readSecrets())
      .map(([key, value]) => `${key}=${value}\n`)
      .join("");
    await vercel(inTeam("env", "set", "--file", "-", "--environment", "production", "--force", "--project", name), { input: secrets });
    writeSite({ address: await deploy(name) });
    return withData(false, firstRun);
  },
  addDomain: (name, domain) => vercel(inTeam("domains", "add", domain, name)),
};
