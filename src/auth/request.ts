// An app's request to connect goes through our own pages, login and connect. It is
// signed as a whole, so it travels as one value that no page or router can reorder.
const PAGES = ["/login", "/connect"];

/** `address` as it was made by Better Auth, with the request in `request` if it is one of our pages. */
export function wrapRequest(address: string, origin: string) {
  const url = new URL(address, origin);
  if (url.origin !== origin || !PAGES.includes(url.pathname) || !url.searchParams.has("sig")) return address;
  return `${url.pathname}?request=${encodeURIComponent(url.search.slice(1))}`;
}
