import type { AnyRouter } from "@tanstack/react-router";
import type { SiteData } from "../server/api.ts";

/**
 * What the page shows. Only set in the browser, where there is one page and one
 * person. It has its own file because a route's loader and component are built
 * into separate ones, and would each get a copy.
 */
export const shown: { site: SiteData | null } = { site: null };

const waiting = new Set<() => void>();

/** Called once a site is on the page, or with null when the page goes away. */
export function setShown(site: SiteData | null) {
  shown.site = site;
  for (const go of waiting) go();
  waiting.clear();
}

/** Reads the site again, and waits until it is on the page and not only loaded. */
export async function reload(router: AnyRouter) {
  // Without `sync`, this would not wait for data that is only out of date.
  await router.invalidate({ sync: true });
  const loaded = () => router.state.matches.find(({ routeId }) => routeId === "/_tree")?.loaderData;
  while (shown.site && loaded() && shown.site !== loaded()) await new Promise<void>((go) => waiting.add(go));
}
