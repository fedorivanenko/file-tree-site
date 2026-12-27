// What Vercel starts. See vite.config.ts.
import { toNodeHandler } from "srvx/node";
import app from "./server.ts";
import { ADDRESS_HEADER } from "./platform/shared.ts";

export default toNodeHandler(
  (request: Request) => {
    // Vercel writes this itself, whatever the visitor sent.
    request.headers.set(ADDRESS_HEADER, request.headers.get("x-vercel-forwarded-for") ?? "");
    return app.fetch(request);
  },
  { trustProxy: true },
);
