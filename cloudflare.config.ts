// What every site gets on Cloudflare. `sites/<name>.jsonc` has what is different per site.
import { bindings, defineConfig } from "cf/config";
import { COMPATIBILITY_DATE, readConfig, useSite } from "./cli/config.ts";

// Set by `pnpm site deploy`. Without it, this is the site on this computer.
if (process.env.SITE_NAME) useSite(process.env.SITE_NAME);
const { name, account_id, database_id, bucket, domains, rate_limit_id } = readConfig();

export default defineConfig({
  accountId: account_id,
  worker: {
    name,
    compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/server.ts",
    workersDev: true,
    // Every version would keep an address of its own, with old code and the data of today.
    previewUrls: false,
    observability: { enabled: true },
    domains,
    env: {
      DB: bindings.d1({ name, id: database_id }),
      ...(bucket && { FILES: bindings.r2({ name: bucket }) }),
      AI: bindings.ai(),
      // Per visitor and Cloudflare location; protects the free AI allowance.
      SEARCH_LIMIT: bindings.rateLimit({ namespace: rate_limit_id, simple: { limit: 60, period: 60 } }),
      BETTER_AUTH_SECRET: bindings.secret(),
    },
  },
});
