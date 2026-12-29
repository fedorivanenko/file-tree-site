import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "../../ui/head.ts";
import { cachedSite } from "../../ui/site-store.ts";

export const Route = createFileRoute("/_tree/")({
  loader: async ({ context, parentMatchPromise }) => pageHead(cachedSite(context.cache) ?? (await parentMatchPromise).loaderData, "/"),
  head: ({ loaderData }) => loaderData ?? {},
});
