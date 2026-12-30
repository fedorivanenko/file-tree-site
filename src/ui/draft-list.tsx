import type { Site } from "../content/tree.ts";
import { CompareButton } from "./comparison.tsx";
/** What visitors don't see like this yet. */
export const draftsOf = (site: Site) => [site.root, ...site.nodes].filter((n) => n.state && (n.state.edited || n.state.removing || !n.state.published));

/** Opens the list, which is at the top of the page. */
export function showDrafts() {
  const list = document.querySelector<HTMLDetailsElement>(".draft-list");
  if (!list) return;
  list.open = true;
  scrollTo({ top: 0 });
  list.querySelector("summary")?.focus({ preventScroll: true });
}

export function DraftList({ site, canCompare, show }: { site: Site; canCompare: boolean; show: (url: string) => void }) {
  const pending = draftsOf(site);
  const broken = [site.root, ...site.nodes].filter((n) => [n.html, ...n.metadata.map(([, value]) => value)].some((html) => html.includes('class="broken"')));
  if (!pending.length && !broken.length) return null;
  return (
    <details className="draft-list">
      <summary>
        {[pending.length ? `Drafts (${pending.length})` : "", broken.length ? `Check links (${broken.length})` : ""].filter(Boolean).join(" · ")}
      </summary>
      {broken.length > 0 && (
        <>
          <p>Missing or hidden links and media</p>
          <ul>
            {broken.map((node) => (
              <li key={node.id}>
                <button type="button" onClick={() => show(node.url)}>
                  {node.url}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <ul>
        {pending.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => show(n.url)}>
              {n.url}
            </button>{" "}
            {n.state?.removing ? "deleted" : n.state?.published ? "edited" : "unpublished"} {canCompare && n.state?.text && <CompareButton id={n.id} />}
          </li>
        ))}
      </ul>
    </details>
  );
}
