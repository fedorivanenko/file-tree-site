import { createFileRoute, notFound } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { getSite } from "../server/api.ts";
import { canonical } from "../content/paths.ts";
import { setShown, shown } from "../ui/shown.ts";
import { Tree } from "../ui/tree.tsx";

// Every address shows the whole tree, so it is loaded once and only read again
// after a change.
export const Route = createFileRoute("/_tree")({
  loader: async ({ location }) => {
    const site = await getSite().catch((error) => {
      // Offline, the page stays as it is. An error in its place would take an unsaved text with it.
      if (shown.site) return shown.site;
      throw error;
    });
    const url = canonical(location.pathname);
    // A preview has no drafts, but the page of one can still switch to editing.
    const isPreview = site.viewer !== null && !site.isEditing;
    if (!isPreview && url !== "/" && !site.nodes.some((node) => node.url === url)) throw notFound();
    return site;
  },
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  component: Page,
});

function Page() {
  const site = Route.useLoaderData();
  useLayoutEffect(() => setShown(site), [site]);
  useLayoutEffect(() => () => setShown(null), []);
  return <Tree site={site} />;
}
