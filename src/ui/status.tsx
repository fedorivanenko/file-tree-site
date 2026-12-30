// The mark on everything that visitors don't see like this yet, and what to do about it.
import { Comparison } from "./comparison.tsx";
import type { SaveState } from "./draft.ts";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { ActionPopup, useOpener } from "./action-popup.tsx";
import { PopupButton } from "./popup-box.tsx";
import { Question } from "./question.tsx";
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
  const [shown, setShown] = useState<"actions" | "comparison" | null>(null);
  const [isAsking, setAsking] = useState(false);
  const close = () => {
    setShown(null);
    setAsking(false);
    setProblem(null);
  };

  const opener = useOpener(shown !== null, () => setShown("actions"), close);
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
  const tool = (label: string, onClick: () => void, isDanger?: boolean) => <PopupButton label={label} disabled={busy} onClick={onClick} isDanger={isDanger} />;
  return (
    <span className="status" data-tool="">
      <button
        type="button"
        className="draft"
        title={removing ? "Visitors still see this" : published ? "Visitors see the published text" : "Visitors can't see this"}
        {...opener}
      >
        {feedback ?? (removing ? "deleted" : published ? "edited" : "draft")}
      </button>
      {shown === "actions" && (
        <ActionPopup label={node.name || "front page"} opener={opener.ref} close={close}>
          {isAsking ? (
            <Question label="discard" disabled={busy} onNo={() => setAsking(false)} onYes={act(desk.commands.discard)}>
              Discard your changes? The published text stays.
            </Question>
          ) : removing ? (
            <>
              <span>Visitors still see it.</span>
              {can.publish && tool("publish deletion", act(desk.commands.publishRemoval), true)}
              {can.move && tool("restore", act(desk.commands.keep))}
            </>
          ) : (
            <>
              {can.history && node.state.text && tool("compare", () => setShown("comparison"))}
              {can.publish && tool("publish", act(desk.commands.publish))}
              {edited && published && can.write && tool("discard", () => setAsking(true), true)}
            </>
          )}
          {problem && <Problem text={problem} />}
        </ActionPopup>
      )}
      {/* Whoever has compared probably wants to publish. */}
      {shown === "comparison" && <Comparison id={node.id} close={() => setShown("actions")} />}
    </span>
  );
}
