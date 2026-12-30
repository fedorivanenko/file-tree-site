import { createFileRoute, notFound } from "@tanstack/react-router";
import { getSite } from "../server/api.ts";
import { canonical } from "../content/paths.ts";
import { withoutRest } from "../ui/deferred-content.ts";
import { Tree } from "../ui/tree.tsx";

// Every address shows the whole tree, so it is loaded once, with the texts that are open. How it changes after
// that is in ui/site-store.ts.
export const Route = createFileRoute("/_tree")({
  loader: async ({ location }) => {
    const site = await getSite();
    const url = canonical(location.pathname);
    // Drafts are not there in what is published, but the page of one can still switch to editing.
    const canEdit = site.viewer !== null && !site.isEditing;
    if (!canEdit && url !== "/" && !site.nodes.some((node) => node.url === url)) throw notFound();
    return withoutRest(site, location);
  },
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  component: Page,
});

function Page() {
  return <Tree loaded={Route.useLoaderData()} />;
}
