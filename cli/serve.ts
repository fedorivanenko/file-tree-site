// Runs the built site on an ordinary server. Used by the Dockerfile.
import path from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { type ServerRequest, serve } from "srvx";
import { staticMiddleware } from "srvx/static";
import { createDb, createFiles } from "../src/platform/node.ts";
import { ADDRESS_HEADER } from "../src/platform/shared.ts";
import type { Db } from "../src/platform/types.ts";
import { ROOT } from "./config.ts";
import { firstRun } from "./first-run.ts";

const { env } = process;

const db = await createDb(env);
await migrate(db, { migrationsFolder: path.join(ROOT, "migrations") });
const token = await firstRun({ db: db as unknown as Db, files: createFiles(env) }, env.SEED_DIRECTORY);

/** Where the build is. */
const DIST = path.join(ROOT, env.SITE_OUT ?? "dist");
const built = path.join(DIST, "server/server.js");
const app = (await import(built)).default as { fetch(request: Request): Promise<Response> };

// Without a proxy in front, what visitors claim about their address or domain
// must not be believed, or login limits would be useless.
const hasProxy = env.TRUST_PROXY === "1";

function addressOf(request: ServerRequest) {
  if (!hasProxy) return request.ip;
  // Visitors can send this header too. The last address is the one the proxy added.
  return (
    request.headers
      .get(env.ADDRESS_HEADER || "x-forwarded-for")
      ?.split(",")
      .at(-1)
      ?.trim() ?? request.ip
  );
}

const server = serve({
  port: Number(env.PORT || 3000),
  hostname: env.HOST || "0.0.0.0",
  trustProxy: hasProxy,
  middleware: [
    async (request, next) => {
      const response = await next();
      if (!new URL(request.url).pathname.startsWith("/assets/") || response.status !== 200) return response;
      // Their names change with their content.
      const headers = new Headers(response.headers);
      headers.set("cache-control", "public, max-age=31536000, immutable");
      return new Response(response.body, { status: 200, headers });
    },
    staticMiddleware({ dir: path.join(DIST, "client") }),
  ],
  fetch(request) {
    request.headers.set(ADDRESS_HEADER, addressOf(request) ?? "");
    return app.fetch(request);
  },
});
await server.ready();
// Only the demo and tests take any free port, on this computer. Elsewhere the address isn't known here.
const isLocal = env.PORT === "0";
const origin = isLocal && server.url ? new URL(server.url).origin : "";
if (token) console.log(`\nNobody has access yet. Open this ${origin ? "link" : "on your site"} to become its owner:\n${origin}/invite#${token}\n`);
if (isLocal) console.log("Listening " + server.url);
else console.log(`The site is running on port ${env.PORT || 3000}`);
