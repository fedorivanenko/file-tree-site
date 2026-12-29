// The mark on everything that visitors don't see like this yet, and what to do about it.
import { Comparison } from "./comparison.tsx";
import { useRef, useState } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { useDismiss } from "./dismiss.ts";
import { Problem } from "./problem.tsx";

export function Status({ node, desk }: { node: EditorNode; desk: Desk }) {
  const { busy, problem, setProblem, run } = useAction();
  const [isOpen, setOpen] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const close = () => {
    setOpen(false);
    setAsking(false);
    setProblem(null);
  };
  useDismiss(isOpen, box, close);

  const { published, edited } = node.state;
  if (published && !edited) return null;
  const can = desk.can(node);
  const act = (command: (node: EditorNode) => Promise<Result<unknown>>) => async () => {
    if (await run(() => command(node))) close();
  };
  const tool = (name: string, onClick: () => void) => (
    <button type="button" disabled={busy} onClick={onClick}>
      {name}
    </button>
  );
  return (
    <span className="status" data-tool="" ref={box}>
      <button
        type="button"
        className="draft"
        aria-expanded={isOpen}
        title={published ? "Visitors see the published text" : "Visitors can't see this"}
        onClick={() => setOpen(!isOpen)}
      >
        {published ? "edited" : "draft"}
      </button>
      {isOpen && (
        <span className="menu">
          {node.state.text && <Comparison id={node.id} />}
          {can.publish && tool("publish", act(desk.commands.publish))}
          {edited && published && can.write && tool(isAsking ? "really discard?" : "discard", isAsking ? act(desk.commands.discard) : () => setAsking(true))}
          {problem && <Problem text={problem} />}
        </span>
      )}
    </span>
  );
}
