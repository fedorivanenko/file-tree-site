import type { SiteData } from "../server/api.ts";
import { canonical } from "../content/paths.ts";

/** Title, description and links for the entry at an address. */
export function pageHead(site: SiteData | undefined, pathname: string) {
  if (!site) return { meta: [{ title: "Not found" }], links: [] };
  const url = canonical(pathname);
  const node = site.nodes.find((node) => node.url === url);
  const summary = (node ?? site.root).summary;
  return {
    meta: [
      { title: node ? `${node.title} — ${site.name}` : site.name },
      ...(summary ? [{ name: "description", content: summary }] : []),
    ],
    links: [
      { rel: "alternate", type: "application/rss+xml", title: site.name, href: "/feed.xml" },
      ...(site.domain ? [{ rel: "canonical", href: `https://${site.domain}${url}` }] : []),
    ],
  };
}
