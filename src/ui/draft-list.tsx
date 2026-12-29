import type { Site } from "../content/tree.ts";
import { Comparison } from "./comparison.tsx";
export function DraftList({ site, show }: { site: Site; show: (url: string) => void }) {
  const pending = [site.root, ...site.nodes].filter((n) => n.state && (n.state.edited || !n.state.published));
  const broken = [site.root, ...site.nodes].filter((n) => [n.html, ...n.metadata.map(([, value]) => value)].some((html) => html.includes('class="broken"')));
  return (
    <details className="draft-list">
      <summary>
        Drafts ({pending.length}){broken.length > 0 && " · Check links (" + broken.length + ")"}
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
      {!pending.length && <p>All changes are published.</p>}
      <ul>
        {pending.map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => show(n.url)}>
              {n.url}
            </button>{" "}
            {n.state?.published ? "edited" : "unpublished"} {n.state?.text && <Comparison id={n.id} />}
          </li>
        ))}
      </ul>
    </details>
  );
}
