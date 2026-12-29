import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Where the site will run: "cloudflare", "vercel", "netlify", or "node" for Docker and ordinary servers. */
const target = process.env.SITE_TARGET ?? "cloudflare";
if (!["cloudflare", "node", "vercel", "netlify"].includes(target)) throw new Error(`SITE_TARGET can't be ${target}`);

/** These hosts get one folder with everything in it, and start it their own way. */
const isServerless = target === "vercel" || target === "netlify";

export default defineConfig(({ command }) => {
  // Search by meaning runs on Cloudflare even during development, so it needs
  // a login. `pnpm dev --ai` turns it on.
  const hasAi = command === "build" || process.env.SITE_AI === "1";
  return {
    define: { __HAS_AI__: JSON.stringify(hasAi) },
    resolve: { alias: { "#platform": path.resolve(import.meta.dirname, `src/platform/${target}-server.ts`) } },
    ...(isServerless && { ssr: { noExternal: true as const } }),
    plugins: [
      target === "cloudflare" &&
        cloudflare({
          viteEnvironment: { name: "ssr" },
          remoteBindings: hasAi,
          // The settings of the site that `pnpm site deploy` builds for.
          configPath: process.env.SITE_CONFIG,
        }),
      tanstackStart(isServerless ? { server: { entry: `server.${target}` } } : {}),
      react(),
    ],
  };
});
