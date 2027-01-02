import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { routeTree } from "./routeTree.gen.ts";
import { parseSearch, stringifySearch } from "./ui/address.ts";
import { based } from "./content/paths.ts";
import { NONCE_HEADER } from "./server/nonce.ts";
import { createCache } from "./ui/site-store.ts";
import { Message } from "./ui/message.tsx";

/** Lets the scripts of the page itself run; see server/handler.ts. */
const readNonce = createIsomorphicFn()
  .server(() => getRequest().headers.get(NONCE_HEADER) ?? undefined)
  .client(() => document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.content);

export function getRouter() {
  // One for every page that is opened, and on the server for every request.
  const cache = createCache();
  return createRouter({
    routeTree,
    context: { cache },
    ssr: { nonce: readNonce() },
    Wrap: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
    parseSearch,
    stringifySearch,
    trailingSlash: "preserve",
    // For Back and reloading; see `go` in tree.tsx for the rest.
    scrollRestoration: true,
    defaultNotFoundComponent: () => (
      <Message title="No such file or directory">
        <a href={based("/")}>Back to the root directory</a>
      </Message>
    ),
    defaultErrorComponent: ({ error }) => <Message title="Something went wrong">{import.meta.env.DEV ? String(error) : "Try again in a moment."}</Message>,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
