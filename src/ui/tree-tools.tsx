import { labels as copyLabels } from "./labels.ts";
import { Bookmark } from "./bookmark.tsx";
import { useState } from "react";
import { pathTo } from "./address.ts";
import type { Place } from "./navigation.ts";
import type { SiteData } from "../server/api.ts";
import type { Store } from "./site-store.ts";

export function TreeTools({ site, store, place }: { site: SiteData; store: Store; place: Place }) {
  const [progress, setProgress] = useState("");
  const folders = site.nodes.filter((n) => n.kind === "folder");
  const last = [...place.open].at(-1);
  const trail = last ? pathTo(place.urls, last) : [];
  const expand = async () => {
    setProgress("Opening folders…");
    try {
      if (site.isPartial) await store.reload();
      await place.go({ open: [...place.open, ...folders.map((n) => n.url)] });
      setProgress("");
    } catch {
      setProgress("Couldn’t open folders. Try again.");
    }
  };
  return (
    <nav className="tree-tools" aria-label={copyLabels.tree}>
      <details>
        <summary>{copyLabels.tree}</summary>
        {folders.length > 0 && (
          <>
            <button type="button" onClick={expand}>
              [{copyLabels.expand}]
            </button>{" "}
          </>
        )}
        {place.open.size > 0 && (
          <button type="button" onClick={() => place.go({ open: [] })}>
            [{copyLabels.collapse}]
          </button>
        )}
        {!site.viewer && <Bookmark />}
        {progress && <span role="status">{progress}</span>}
      </details>
      {trail.length > 1 && (
        <div aria-label="Path">
          <button type="button" onClick={() => place.go({ open: [] })}>
            /
          </button>
          {trail.map((url) => (
            <button
              type="button"
              key={url}
              onClick={() => {
                void place.go({ open: pathTo(place.urls, url) });
                document.querySelector(`[data-url="${CSS.escape(url)}"]`)?.scrollIntoView({ block: "nearest" });
              }}
            >
              {site.nodes.find((n) => n.url === url)?.name}
            </button>
          ))}
        </div>
      )}
    </nav>
  );
}
