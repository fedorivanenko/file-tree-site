// The mark on everything that visitors don't see like this yet, and what to do about it.
import { Comparison } from "./comparison.tsx";
import type { SaveState } from "./draft.ts";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { Dialog } from "./dialog.tsx";
import { Problem } from "./problem.tsx";

const CurrentSave = createContext<SaveState>(null);
export const ReportSave = createContext<(state: SaveState) => void>(() => {});
export function SaveScope({ children }: { children: ReactNode }) {
  const [status, report] = useState<SaveState>(null);
  return (
    <ReportSave value={report}>
      <CurrentSave value={status}>{children}</CurrentSave>
    </ReportSave>
  );
}

export function Status({ node, desk, fallback = null }: { node: EditorNode; desk: Desk; fallback?: ReactNode }) {
  const { busy, problem, setProblem, run } = useAction();
  const [isOpen, setOpen] = useState(false);
  const [isAsking, setAsking] = useState(false);
  const close = () => {
    setOpen(false);
    setAsking(false);
    setProblem(null);
  };

  const status = useContext(CurrentSave);
  const { published, edited, removing } = node.state;
  const feedback = status && (
    <span role="status" className="save-status" data-state={status}>
      {status}
    </span>
  );
  if (published && !edited && !removing) return feedback ? <span className="status">{feedback}</span> : fallback;
  const can = desk.can(node);
  const act = (command: (node: EditorNode) => Promise<Result<unknown>>) => async () => {
    if (await run(() => command(node))) close();
  };
  const tool = (name: string, onClick: () => void) => (
    <button type="button" disabled={busy} onClick={onClick} aria-label={name} data-danger={/delet|discard|hide/.test(name) || undefined}>
      [{name}]
    </button>
  );
  return (
    <span className="status" data-tool="">
      <button
        type="button"
        className="draft"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title={removing ? "Visitors still see this" : published ? "Visitors see the published text" : "Visitors can't see this"}
        onClick={() => setOpen(!isOpen)}
      >
        {feedback ?? (removing ? "deleted" : published ? "edited" : "draft")}
      </button>
      {isOpen && (
        <Dialog title={node.name || "front page"} close={close}>
          {removing ? (
            <>
              <p>Deleted{node.kind === "folder" && ", with everything inside it"}. Visitors see it until you publish that. Then it goes to the trash.</p>
              {can.publish && tool("publish deletion", act(desk.commands.publishRemoval))}
              {can.move && tool("restore", act(desk.commands.keep))}
            </>
          ) : (
            <>
              {node.state.text && <Comparison id={node.id} />}
              {can.publish && tool("publish", act(desk.commands.publish))}
              {edited &&
                published &&
                can.write &&
                tool(isAsking ? "really discard?" : "discard", isAsking ? act(desk.commands.discard) : () => setAsking(true))}
            </>
          )}
          {problem && <Problem text={problem} />}
        </Dialog>
      )}
    </span>
  );
}
