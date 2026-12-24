// The mark on everything that visitors don't see like this yet, and what to do about it.
import { useRef, useState } from "react";
import { canChange, canPublish } from "../auth/roles.ts";
import type { Node } from "../content/tree.ts";
import { discardDraft, publishEntry } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Viewer } from "./desk.ts";
import { useDismiss } from "./dismiss.ts";
import { Problem } from "./problem.tsx";

type Props = {
  node: Node;
  viewer: Viewer;
  /** Saves what is being written, if it is this entry. */
  onBefore: () => boolean | Promise<boolean>;
};

export function Status({ node, viewer, onBefore }: Props) {
  const { busy, problem, setProblem, run } = useAction();
  const [isOpen, setOpen] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  // The counter may go up while the text is saved.
  const latest = useRef(node);
  latest.current = node;

  useDismiss(isOpen, box, () => {
    setOpen(false);
    setAsking(false);
    setProblem(null);
  });

  if (node.published && !node.edited) return null;
  const label = node.published ? "edited" : "draft";
  const act = (request: typeof publishEntry) => async () => {
    if (!(await onBefore())) return;
    if (await run(() => request({ data: { id: node.id, edits: latest.current.edits } }))) setOpen(false);
  };
  const tool = (name: string, onClick: () => void) => (
    <button type="button" disabled={busy} onClick={onClick}>
      {name}
    </button>
  );
  return (
    <span className="status" ref={box}>
      <button type="button" className="draft" aria-expanded={isOpen} title={node.published ? "Visitors see the published text" : "Visitors can't see this"} onClick={() => setOpen(!isOpen)}>
        {label}
      </button>
      {isOpen && (
        <span className="menu">
          {canPublish(viewer.role) && tool("publish", act(publishEntry))}
          {node.edited && node.published && canChange(viewer.role, node) && tool(isAsking ? "really discard?" : "discard", isAsking ? act(discardDraft) : () => setAsking(true))}
          {problem && <Problem text={problem} />}
        </span>
      )}
    </span>
  );
}
