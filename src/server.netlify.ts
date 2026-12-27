// What Netlify starts. See vite.config.ts.
import app from "./server.ts";
import { ADDRESS_HEADER } from "./platform/shared.ts";

export default (original: Request, { ip }: { ip?: string }) => {
  const headers = new Headers(original.headers);
  headers.set(ADDRESS_HEADER, ip ?? "");
  return app.fetch(new Request(original, { headers }));
};
