// The platform of the running app. vite.config.ts makes this "#platform".
import { createPlatform } from "./serverless.ts";

/** Netlify's own global. Its `context` is that of the request that is being answered. */
declare const Netlify: { context: { waitUntil(work: Promise<unknown>): void } | null };

export const platform = createPlatform(process.env, "netlify", (work) =>
  Netlify.context?.waitUntil(work.catch((error) => console.error(error))),
);
