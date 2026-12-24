import { useEffect, useRef, useState } from "react";
import { canChange } from "../auth/roles.ts";
import type { Node } from "../content/tree.ts";
import { getHistory, readVersion, reuseVersion } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Viewer } from "./desk.ts";
import { Problem } from "./problem.tsx";

type Version = { version: number; savedAt: number; savedBy: string; isDraft: boolean };

/** Earlier versions of a text, in its place. */
export function History({ node, viewer, onClose }: { node: Node; viewer: Viewer; onClose: () => void }) {
  const { id, edits } = node;
  const { busy, problem, run } = useAction();
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [open, setOpen] = useState<{ version: number; html: string } | null>(null);
  const panel = useRef<HTMLElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when it opens
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    run(() => getHistory({ data: { id } }), false).then((read) => read && setVersions(read.value));
  }, [id]);

  // On the document, because a button loses the focus while it is busy.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => event.key === "Escape" && !event.defaultPrevented && onClose();
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const show = async (version: number) => {
    if (open?.version === version) return setOpen(null);
    const read = await run(() => readVersion({ data: { id, version } }), false);
    if (read) setOpen({ version, html: read.value });
  };
  const reuse = async (version: number) => {
    if (await run(() => reuseVersion({ data: { id, version, edits } }))) onClose();
  };

  return (
    <section ref={panel} className="versions" aria-label={`History of ${node.name || "the front page"}`} tabIndex={-1}>
      <button type="button" onClick={onClose}>
        [back to the text]
      </button>
      {problem && <Problem text={problem} />}
      {!versions && !problem && <p>loading</p>}
      {versions?.map(({ version, savedAt, savedBy, isDraft }) => (
        <div key={version}>
          <button type="button" className="version" disabled={busy} aria-expanded={open?.version === version} onClick={() => show(version)}>
            <span>{new Date(savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
            <span>{savedBy}</span>
            <span className={isDraft ? "draft" : undefined}>{isDraft ? "draft" : "published"}</span>
          </button>
          {open?.version === version && (
            <>
              <div className="past prose" dangerouslySetInnerHTML={{ __html: open.html }} />
              {canChange(viewer.role, node) && (
                <button type="button" disabled={busy} onClick={() => reuse(version)} title="Your current draft goes to the history.">
                  [use this as the draft]
                </button>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
