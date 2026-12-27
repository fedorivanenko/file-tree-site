// Gives the CLI the same database and files the site uses, on this computer or online.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Bindings, createDb, createFiles } from "../src/platform/cloudflare.ts";
import type { Db, Files } from "../src/platform/types.ts";
import { createDb as createLibsql, createFiles as createSmallFiles } from "../src/platform/serverless.ts";
import { ROOT, readConfig, readSecrets, readSite } from "./config.ts";

/** Set in the Docker image, where the site's data is right here. */
export const isServer = process.env.SITE_TARGET === "node";

export async function withData<T>(isLocal: boolean, work: (data: { db: Db; files: Files }) => Promise<T>) {
  if (isServer) {
    const node = await import("../src/platform/node.ts");
    return work({ db: (await node.createDb(process.env)) as unknown as Db, files: node.createFiles(process.env) });
  }
  const host = isLocal ? "cloudflare" : (readSite().host ?? "cloudflare");
  if (host === "vercel" || host === "netlify") {
    const env = readSecrets();
    const db = createLibsql(env);
    return work({ db, files: createSmallFiles(db, env, host) });
  }
  if (host !== "cloudflare") throw new Error("The data of this site is only on its server.");
  // Not part of the Docker image.
  const { getPlatformProxy } = await import("wrangler");
  const { name, account_id, d1_databases, r2_buckets = [] } = readConfig();
  if (!isLocal && !d1_databases[0].database_id) throw new Error("The site is not online yet. Run: pnpm site setup");
  const remote = !isLocal;
  const directory = path.join(ROOT, ".wrangler");
  mkdirSync(directory, { recursive: true });
  const configPath = path.join(directory, isLocal ? "cli-local.json" : `cli-online-${name}.json`);
  const config = {
    name,
    account_id,
    compatibility_date: "2026-12-17",
    d1_databases: d1_databases.map((each) => ({ ...each, remote })),
    r2_buckets: r2_buckets.map((each) => ({ ...each, remote })),
  };
  writeFileSync(configPath, JSON.stringify(config));
  const { env, dispose } = await getPlatformProxy<Pick<Bindings, "DB" | "FILES">>({
    configPath,
    persist: { path: path.join(ROOT, ".wrangler/state/v3") },
    remoteBindings: remote,
  });
  try {
    const db = createDb(env.DB);
    return await work({ db, files: createFiles(db, env.FILES) });
  } finally {
    await dispose();
  }
}
