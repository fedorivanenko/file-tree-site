import { createFileRoute, redirect } from "@tanstack/react-router";
import { isFileAddress } from "../../content/paths.ts";
import { pageHead } from "../../ui/head.ts";
import { cachedSite } from "../../ui/site-store.ts";

export const Route = createFileRoute("/_tree/$")({
  beforeLoad: ({ location }) => {
    // Entries open at addresses with a slash at the end; files have an extension.
    const { pathname, searchStr } = location;
    if (pathname.endsWith("/") || isFileAddress(pathname)) return;
    throw redirect({ href: `${pathname}/${searchStr}`, statusCode: 308 });
  },
  loader: async ({ context, parentMatchPromise, location }) => pageHead(cachedSite(context.cache) ?? (await parentMatchPromise).loaderData, location.pathname),
  head: ({ loaderData }) => loaderData ?? {},
});
