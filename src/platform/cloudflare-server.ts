// The platform of the running app. vite.config.ts makes this "#platform".
import { env, waitUntil } from "cloudflare:workers";
import { type Bindings, createPlatform } from "./cloudflare.ts";

const { AI, ...bindings } = env as Bindings;

export const platform = createPlatform(__HAS_AI__ ? { ...bindings, AI } : bindings, (work) =>
  waitUntil(work.catch((error) => console.error(error))),
);
