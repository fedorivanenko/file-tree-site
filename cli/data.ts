// Gives the CLI the same database and files the site uses, on this computer or online.
import path from "node:path";
import { type Bindings, createDb, createFiles } from "../src/platform/cloudflare.ts";
import type { Db, Files } from "../src/platform/types.ts";
import { createDb as createLibsql, createFiles as createSmallFiles } from "../src/platform/serverless.ts";
import { LOCAL_STATE, readConfig, readSecrets, readSite, wranglerConfig } from "./config.ts";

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
  if (!isLocal && !readConfig().database_id) throw new Error("The site is not online yet. Run: pnpm site setup");
  const { env, dispose } = await getPlatformProxy<Pick<Bindings, "DB" | "FILES">>({
    configPath: wranglerConfig({ remote: !isLocal }),
    persist: { path: path.join(LOCAL_STATE, "v3") },
    remoteBindings: !isLocal,
  });
  try {
    const db = createDb(env.DB);
    return await work({ db, files: createFiles(db, env.FILES) });
  } finally {
    await dispose();
  }
}
