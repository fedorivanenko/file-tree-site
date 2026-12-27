import { agree, step } from "../ask.ts";
import { ROOT, readSecrets, readSite, writeSite } from "../config.ts";
import { hostTool, mustLogIn, readJson } from "./tool.ts";
import { findToken, plain } from "./text.ts";
import type { Host } from "./types.ts";

const railway = hostTool("@railway/cli@5.91.2");

function where(name: string) {
  const { project_id } = readSite();
  if (!project_id) throw new Error("This site has no project on Railway yet. Run setup again.");
  return ["--project", project_id, "--environment", "production", "--service", name];
}

const VARIABLES = {
  // Railway's own proxy is in front of the site.
  TRUST_PROXY: "1",
  ADDRESS_HEADER: "x-real-ip",
  PORT: "3000",
  // Railway's disks belong to root.
  RAILWAY_RUN_UID: "0",
};

/** Railway builds the Dockerfile. What .gitignore names stays here, such as the settings of your sites. */
async function deploy(name: string) {
  step(`Uploading ${name}. Railway builds it, which takes a few minutes`);
  await railway(["up", ROOT, "--path-as-root", "--ci", ...where(name)]);
  return readSite().address ?? "";
}

export const onRailway: Host = {
  label: "Railway, with its own disk (paid)",
  deploy,
  async setup(name) {
    await mustLogIn(railway, ["whoami"], ["login"]);
    if (!(await agree(`Put "${name}" online on Railway?`))) return null;
    if (!readSite().project_id) {
      const made = readJson<{ id?: string; projectId?: string; project?: { id: string } }>(await railway(["init", "--name", name, "--json"]));
      const id = made.projectId ?? made.project?.id ?? made.id;
      if (!id) throw new Error("Railway did not say which project it made. Delete it in the dashboard, then try again.");
      writeSite({ project_id: id });
    }
    if (!readSite().created) {
      // `add` only knows the project that `init` or `link` chose for the folder.
      await railway(["link", "--project", readSite().project_id as string, "--environment", "production", "--json"]);
      await railway(["add", "--service", name, "--json"]);
      writeSite({ created: true });
    }
    // Before the first start, so that nothing is ever written outside the disk.
    if (!readSite().has_disk) {
      await railway(["volume", ...where(name), "add", "--mount-path", "/data", "--json"]);
      writeSite({ has_disk: true });
    }
    const variables = Object.entries({ ...VARIABLES, ...readSecrets() }).map(([key, value]) => `${key}=${value}`);
    await railway(["variable", "set", ...variables, "--skip-deploys", ...where(name)]);
    if (!readSite().address) {
      const [flag, id, ...rest] = where(name);
      const answer = await railway(["domain", "--port", "3000", "--json", flag, id, ...rest]);
      const address = /[\w-]+(\.[\w-]+)*\.railway\.app/.exec(answer)?.[0];
      if (!address) throw new Error(`Railway did not say which address the site has: ${answer.slice(0, 300)}`);
      writeSite({ address: `https://${address}` });
    }
    await deploy(name);
    return findToken(await railway(["logs", "--deployment", "--lines", "200", ...where(name)]));
  },
  addDomain: (name, domain) => railway(["domain", domain, "--port", "3000", ...where(name)]),
  remote: (name, args) => railway(["ssh", ...where(name), "--", "node", "cli/site.ts", ...args.map(plain)]),
};
