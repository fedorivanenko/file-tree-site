declare module "#platform" {
  export const platform: import("./platform/types.ts").Platform;
}
declare module "cloudflare:workers" {
  export const env: unknown;
  export function waitUntil(work: Promise<unknown>): void;
}
/** Set in vite.config.ts. */
declare const __HAS_AI__: boolean;
declare const __STATIC__: boolean;
