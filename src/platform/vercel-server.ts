// The platform of the running app. vite.config.ts makes this "#platform".
import { waitUntil } from "@vercel/functions";
import { createPlatform } from "./serverless.ts";

export const platform = createPlatform(process.env, "vercel", (work) =>
  waitUntil(work.catch((error) => console.error(error))),
);
