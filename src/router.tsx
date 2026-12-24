import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen.ts";
import { parseSearch, stringifySearch } from "./ui/address.ts";
import { createCache } from "./ui/site.ts";
import { Message } from "./ui/message.tsx";

export function getRouter() {
  // One for every page that is opened, and on the server for every request.
  const cache = createCache();
  return createRouter({
    routeTree,
    context: { cache },
    Wrap: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
    parseSearch,
    stringifySearch,
    trailingSlash: "preserve",
    // For Back and reloading; see `go` in tree.tsx for the rest.
    scrollRestoration: true,
    defaultNotFoundComponent: () => (
      <Message title="No such file or directory">
        <a href="/">Back to the root directory</a>
      </Message>
    ),
    defaultErrorComponent: ({ error }) => (
      <Message title="Something went wrong">{import.meta.env.DEV ? String(error) : "Try again in a moment."}</Message>
    ),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
