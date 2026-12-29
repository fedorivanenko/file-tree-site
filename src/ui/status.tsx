// The mark on everything that visitors don't see like this yet, and what to do about it.
import { Comparison } from "./comparison.tsx";
import { useState } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { MenuDialog } from "./menu-dialog.tsx";
import { Problem } from "./problem.tsx";

export function Status({ node, desk }: { node: EditorNode; desk: Desk }) {
  const { busy, problem, setProblem, run } = useAction();
  const [isOpen, setOpen] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const close = () => {
    setOpen(false);
    setAsking(false);
    setProblem(null);
  };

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
    <span className="status" data-tool="">
      <button
        type="button"
        className="draft"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title={published ? "Visitors see the published text" : "Visitors can't see this"}
        onClick={() => setOpen(!isOpen)}
      >
        {published ? "edited" : "draft"}
      </button>
      {isOpen && (
        <MenuDialog title={node.name || "front page"} close={close}>
          {node.state.text && <Comparison id={node.id} />}
          {can.publish && tool("publish", act(desk.commands.publish))}
          {edited && published && can.write && tool(isAsking ? "really discard?" : "discard", isAsking ? act(desk.commands.discard) : () => setAsking(true))}
          {problem && <Problem text={problem} />}
        </MenuDialog>
      )}
    </span>
  );
}
