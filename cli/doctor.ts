import { count } from "drizzle-orm";
import { entry } from "../src/db/schema.ts";
import { readS3, type Env } from "../src/platform/shared.ts";
import { readSite, readSecrets, readConfig } from "./config.ts";
import { withData, isServer } from "./data.ts";

export function validateEnv(env: Env) {
  if (env.DATABASE_TOKEN && !env.DATABASE_URL) throw new Error("DATABASE_TOKEN needs DATABASE_URL.");
  if (env.DATABASE_URL && !URL.canParse(env.DATABASE_URL)) throw new Error("Use an absolute DATABASE_URL.");
  if (!env.S3_BUCKET && [env.S3_ENDPOINT, env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY].some(Boolean))
    throw new Error("Set S3_BUCKET or remove unused S3 settings.");
  if (env.S3_ENDPOINT && !URL.canParse(env.S3_ENDPOINT)) throw new Error("Check S3_ENDPOINT.");
  readS3(env);
  if (Boolean(env.CLOUDFLARE_ACCOUNT_ID) !== Boolean(env.CLOUDFLARE_API_TOKEN))
    throw new Error("Search requires both CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.");
  if (env.PORT && (!/^\d+$/.test(env.PORT) || Number(env.PORT) > 65535)) throw new Error("PORT must be between 0 and 65535.");
}

export async function verify(address: string) {
  const url = new URL(address);
  if (url.protocol !== "https:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") throw new Error("Use HTTPS for the deployed site.");
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html") || !(await response.text()).includes('class="listing"'))
    throw new Error("Expected a readable file tree. Check the deployment and domain.");
  console.log("Verified " + url.origin + " (" + response.status + ")");
}
export async function doctor(local: boolean) {
  const config = local || isServer ? null : readSite();
  const env = isServer ? process.env : config ? readSecrets() : {};
  validateEnv(env);
  if (config?.host === "vercel" || config?.host === "netlify") {
    for (const key of ["DATABASE_URL", "BETTER_AUTH_SECRET"]) if (!env[key]) throw new Error("Missing " + key + ". Run site setup.");
  } else if (config && !readConfig().d1_databases[0].database_id) throw new Error("Missing D1 binding. Run site setup.");
  console.log("Configuration OK");
  try {
    await withData(local, async ({ db, files }) => {
      const [row] = await db.select({ total: count() }).from(entry);
      console.log("Database connected. " + row.total + " entries including trash. Upload limit " + files.largest + " bytes.");
    });
  } catch {
    throw new Error("Cannot read the entries table. Check database credentials and migrations. For a new local site run pnpm dev first.");
  }
  if (config?.address) await verify(config.address);
}
