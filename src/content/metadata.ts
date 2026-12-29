export type Metadata = { title: string; description: string; image: string };

export function siteMetadata(settings: ReadonlyMap<string, string>): Metadata {
  return {
    title: settings.get("meta.title") ?? "",
    description: settings.get("meta.description") ?? "",
    image: settings.get("meta.image") ?? "",
  };
}

export function isPageMetadata(key: string) {
  return key === "meta.title" || key === "meta.description";
}
export function visibleAttribute([key]: [string, unknown]) {
  return !!key && key !== "summary" && !isPageMetadata(key);
}
