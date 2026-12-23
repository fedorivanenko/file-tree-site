import { createFileRoute, notFound } from "@tanstack/react-router";
import { getSite } from "../server/api.ts";
import { canonical } from "../content/paths.ts";
import { Tree } from "../ui/tree.tsx";

// Every address shows the whole tree, so it is loaded once and only read again
// after a change.
export const Route = createFileRoute("/_tree")({
  loader: async ({ location }) => {
    const site = await getSite();
    const url = canonical(location.pathname);
    if (url !== "/" && !site.nodes.some((node) => node.url === url)) throw notFound();
    return site;
  },
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  component: () => <Tree site={Route.useLoaderData()} />,
});
