import { agree, choose, step } from "../ask.ts";
import { readSecrets, readSite, writeSite } from "../config.ts";
import { withData } from "../data.ts";
import { firstRun } from "../first-run.ts";
import { bundleForNetlify } from "./bundle.ts";
import { prepareDatabase, updateTables } from "./database.ts";
import { hostTool, mustLogIn, readJson } from "./tool.ts";
import type { Host } from "./types.ts";

const netlify = hostTool("netlify-cli@27.33.0");
const api = async <T>(method: string, data: object = {}) => readJson<T>(await netlify(["api", method, "--data", JSON.stringify(data)]));

type Found = { id: string; ssl_url?: string; url?: string; custom_domain?: string | null; domain_aliases?: string[] };

function project() {
  const { project_id } = readSite();
  if (!project_id) throw new Error("This site has no project on Netlify yet. Run setup again.");
  return project_id;
}

async function deploy(name: string) {
  const directory = await bundleForNetlify(name);
  await updateTables();
  step("Uploading");
  await netlify(
    ["deploy", "--prod", "--no-build", "--dir", "static", "--functions", "functions", "--site", project(), "--json"],
    { cwd: directory },
  );
  const { ssl_url, url } = await api<Found>("getSite", { site_id: project() });
  return ssl_url ?? url ?? `https://${name}.netlify.app`;
}

export const onNetlify: Host = {
  label: "Netlify, with a free Turso database (files up to 19 MB)",
  deploy,
  async setup(name) {
    await mustLogIn(netlify, ["api", "getCurrentUser"], ["login"]);
    await prepareDatabase(name);
    if (!(await agree(`Put "${name}" online on Netlify?`))) return null;
    if (!readSite().project_id) {
      const teams = await api<{ slug: string; name: string }[]>("listAccountsForUser");
      const { slug } = await choose("Which Netlify team?", teams, (team) => team.name);
      const { id } = await api<Found>("createSiteInTeam", { account_slug: slug, body: { name } });
      writeSite({ project_id: id });
    }
    for (const [key, value] of Object.entries(readSecrets())) {
      await netlify(["env:set", key, value, "--context", "production", "--secret", "--force", "--site", project()]);
    }
    writeSite({ address: await deploy(name) });
    return withData(false, firstRun);
  },
  async addDomain(name, domain) {
    const { custom_domain, domain_aliases = [] } = await api<Found>("getSite", { site_id: project() });
    const body = custom_domain && custom_domain !== domain ? { domain_aliases: [...new Set([...domain_aliases, domain])] } : { custom_domain: domain };
    await api("updateSite", { site_id: project(), body });
    return `At the company that has your domain, point ${domain} to ${name}.netlify.app (CNAME), or a domain without www to apex-loadbalancer.netlify.com (ALIAS).`;
  },
};
