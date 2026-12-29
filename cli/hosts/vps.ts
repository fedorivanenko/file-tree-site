// Any server with Docker that you can reach with SSH. It gets the code, and builds and runs it with compose.yaml.
import { agree, ask, step } from "../ask.ts";
import { ROOT, readSecrets, readSite, writeSite } from "../config.ts";
import { checkDomain, checkServer, findToken, plain } from "./text.ts";
import { call } from "./tool.ts";
import type { Host } from "./types.ts";

function ssh(command: string, options: Parameters<typeof call>[2] = {}) {
  const { server } = readSite();
  if (!server) throw new Error("This site has no server yet. Run setup again.");
  return call("ssh", [checkServer(server), command], options);
}

const folder = (name: string) => `file-tree-site/${plain(name)}`;
const compose = (name: string, command: string) => `cd ${folder(name)}/code && docker compose --project-name ${plain(name)} ${command}`;

/** Everything that is or could be in git. That leaves out the settings of your sites and what was built here. */
async function pack() {
  const files = (await call("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  const { create } = await import("./tar.ts");
  return create(ROOT, files);
}

async function deploy(name: string) {
  const { domains = [] } = readSite();
  const settings = Object.entries({ ...readSecrets(), DOMAINS: domains.map(checkDomain).join(", ") });
  const at = folder(name);
  step(`Uploading ${name}`);
  await ssh(`mkdir -p ${at} && rm -rf ${at}/next && mkdir ${at}/next && tar -xzf - -C ${at}/next`, { input: await pack() });
  // On its own input, so that no other user of the server sees it in the list of programs.
  await ssh(`umask 077 && cat > ${at}/next/.env`, { input: settings.map(([key, value]) => `${key}='${value.replaceAll("'", "")}'\n`).join("") });
  await ssh(`rm -rf ${at}/old && if [ -d ${at}/code ]; then mv ${at}/code ${at}/old; fi && mv ${at}/next ${at}/code`);
  step("Building and starting. The first time takes a few minutes");
  await ssh(compose(name, "up --detach --build --remove-orphans"), { show: true });
  return `https://${domains[0]}`;
}

async function mustHaveDocker() {
  await ssh("docker compose version").catch((error: Error) => {
    throw new Error(
      `${error.message}\n\nThe server has to have Docker, and you have to be allowed to use it. See https://docs.docker.com/engine/install/ then run setup again.`,
    );
  });
}

/** The site and Caddy have to be ready before the log has the link. */
async function waitForToken(name: string) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const log = await ssh(compose(name, "logs --no-color --no-log-prefix --tail 200 site"));
    if (/is running on port/.test(log)) return findToken(log);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`The site did not start. Look at its log on the server: ${compose(name, "logs site")}`);
}

export const onVps: Host = {
  label: "Your own server with Docker, over SSH",
  deploy,
  async setup(name) {
    const known = readSite();
    const server = checkServer(await ask("Server, such as root@203.0.113.7", known.server));
    const domains = (await ask("Domains, with commas between them", known.domains?.join(", ")))
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(checkDomain);
    if (!domains.length) throw new Error("The site needs a domain, because logging in needs https. Point one to the server first.");
    if (!(await agree(`Put "${name}" online on ${server}?`))) return null;
    writeSite({ server, domains, address: `https://${domains[0]}` });
    await mustHaveDocker();
    await deploy(name);
    return waitForToken(name);
  },
  async addDomain(name, domain) {
    const before = readSite().domains ?? [];
    writeSite({ domains: [...new Set([...before, domain])] });
    try {
      await deploy(name);
    } catch (error) {
      writeSite({ domains: before });
      throw error;
    }
    return `Point ${domain} to the server's address (an A record). The certificate comes by itself after that.`;
  },
  remote: (name, args) => ssh(compose(name, `exec -T site node cli/site.ts ${args.map(plain).join(" ")}`)),
};
