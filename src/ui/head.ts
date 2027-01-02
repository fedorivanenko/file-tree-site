import { template } from "./template.ts";
import type { SiteData } from "../server/api.ts";
import { based, canonical, previewOf } from "../content/paths.ts";

/** Title, description and links for the entry at an address, and what other sites show with a link to it. */
export function pageHead(site: SiteData | undefined, pathname: string) {
  if (!site) return { meta: [{ title: "Not found" }], links: [] };
  const url = canonical(pathname);
  const node = site.nodes.find((node) => node.url === url);
  const siteTitle = site.meta?.title || site.name;
  const summary = (node ? node.pageMeta?.description || node.summary : site.meta?.description || site.root.summary) || template.description;
  const title = node ? node.pageMeta?.title || node.title : siteTitle;
  const origin = site.domain ? `https://${site.domain}` : site.origin;
  const image = origin + (site.meta?.image || template.socialImage || previewOf(url));
  const date = node?.kind === "note" && /^\d{4}-\d{2}-\d{2}$/.test(node.detail) ? node.detail : null;
  const website = { "@type": "WebSite", name: siteTitle, url: `${origin}/` };
  const about = { ...(summary ? { description: summary } : {}) };
  const folders = node ? site.nodes.filter((each) => each !== node && each.kind === "folder" && url.startsWith(each.url)) : [];
  return {
    meta: [
      { title: node ? `${title} — ${siteTitle}` : siteTitle },
      ...(summary
        ? [
            { name: "description", content: summary },
            { property: "og:description", content: summary },
          ]
        : []),
      { property: "og:title", content: title },
      { property: "og:site_name", content: siteTitle },
      { property: "og:type", content: date ? "article" : "website" },
      { property: "og:url", content: origin + url },
      { property: "og:image", content: image },
      // A picture from the gallery can have any size.
      ...(site.meta?.image
        ? []
        : [
            { property: "og:image:width", content: "1200" },
            { property: "og:image:height", content: "630" },
          ]),
      { property: "og:image:alt", content: summary ? `${title}: ${summary}` : title },
      { name: "twitter:card", content: "summary_large_image" },
      ...(date ? [{ property: "article:published_time", content: date }] : []),
      ...(node ? [] : [{ "script:ld+json": { "@context": "https://schema.org", ...website, ...about } }]),
      ...(node && date
        ? [
            {
              "script:ld+json": {
                "@context": "https://schema.org",
                "@type": "BlogPosting",
                headline: title,
                ...about,
                datePublished: date,
                url: origin + url,
                image,
                isPartOf: website,
              },
            },
          ]
        : []),
      ...(folders.length
        ? [
            {
              "script:ld+json": {
                "@context": "https://schema.org",
                "@type": "BreadcrumbList",
                itemListElement: [...folders, node as (typeof folders)[number]].map((each, at) => ({
                  "@type": "ListItem",
                  position: at + 1,
                  name: each.title,
                  item: origin + each.url,
                })),
              },
            },
          ]
        : []),
    ],
    links: [
      { rel: "alternate", type: "application/rss+xml", title: site.name, href: based("/feed.xml") },
      ...(site.domain ? [{ rel: "canonical", href: origin + url }] : []),
    ],
  };
}
