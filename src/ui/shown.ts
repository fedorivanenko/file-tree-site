import type { SiteData } from "../server/api.ts";

/**
 * What the page shows. Only set in the browser, where there is one page and one
 * person. It has its own file because a route's loader and component are built
 * into separate ones, and would each get a copy.
 */
export const shown: { site: SiteData | null } = { site: null };
