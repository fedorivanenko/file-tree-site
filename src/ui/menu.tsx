import { type ComponentProps, Fragment, useRef, useState } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { ActionPopup } from "./action-popup.tsx";
import type { Desk } from "./editor-session.ts";
import { Dialog } from "./dialog.tsx";
import { copyLink, summonKeyboard } from "./input.ts";
import { PopupButton } from "./popup-box.tsx";
import { Problem } from "./problem.tsx";

export function Menu({ node, desk, onFill }: { node: EditorNode; desk: Desk; onFill?: () => void }) {
  const { busy, problem, setProblem, run } = useAction();
  const [shown, setShown] = useState<"actions" | "folders" | null>(null);
  const [isAsking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  /** A press on the button closes the menu before the click, which would open it again. */
  const wasOpen = useRef(false);
  const close = () => {
    setShown(null);
    setAsking(false);
    setProblem(null);
  };
  const can = desk.can(node);
  if (!can.move && !can.publish && !can.history) return null;

  const act = async (command: () => Promise<Result<unknown>>) => {
    if (await run(command)) close();
  };
  const leave = (next: () => void) => () => {
    close();
    next();
  };
  const tool = (label: string, onClick: () => void, more?: Partial<ComponentProps<typeof PopupButton>>) => (
    <PopupButton label={label} disabled={busy} onClick={onClick} {...more} />
  );
  const atOnce = node.state.published ? "Visitors see this immediately" : undefined;

  return (
    <span className="actions" data-tool="" data-open={shown !== null || undefined}>
      <button
        ref={opener}
        type="button"
        aria-expanded={shown !== null}
        aria-label={`Actions for ${node.name || "the front page"}`}
        onPointerDown={() => {
          wasOpen.current = shown !== null;
        }}
        onClick={(event) => (shown || (event.detail && wasOpen.current) ? close() : setShown("actions"))}
      >
        […]
      </button>
      {shown === "actions" && (
        <ActionPopup label={node.name || "front page"} opener={opener} close={close}>
          {isAsking ? (
            <Fragment key="question">
              <span role="alert">
                Move {node.name}
                {node.kind === "folder" ? " and everything inside it" : ""} to trash?{node.state.published && " Visitors see it until you publish that."}
              </span>
              {tool("delete", () => act(() => desk.commands.remove(node)), { isDanger: true })}
              {/* The button that had the focus is gone. */}
              <PopupButton label="cancel" autoFocus onClick={() => setAsking(false)} />
            </Fragment>
          ) : (
            <Fragment key="actions">
              {/* Notes and folders have their name among their attributes. */}
              {can.move &&
                !can.write &&
                tool(
                  "rename",
                  () => {
                    summonKeyboard();
                    leave(() => desk.commands.startNaming(node))();
                  },
                  { title: atOnce },
                )}
              {can.move && tool("Move to another folder", () => setShown("folders"), { icon: "move" })}
              {onFill && tool("Open in a pop-up", leave(onFill), { icon: "full" })}
              {desk.features.copyLink &&
                tool(
                  "Copy link",
                  async () => {
                    if (await copyLink(node.url)) close();
                    else setProblem("The browser did not allow copying.");
                  },
                  { icon: "link" },
                )}
              {can.history &&
                tool(
                  "history",
                  leave(() => desk.commands.openHistory(node)),
                )}
              {node.state.published
                ? can.hide && tool("hide", () => act(() => desk.commands.hide(node)), { title: atOnce, isDanger: true })
                : can.publish && tool("publish", () => act(() => desk.commands.publish(node)), { title: "Visitors see it from then on" })}
              {can.move && !node.state.removing && tool("delete", () => setAsking(true), { isDanger: true })}
            </Fragment>
          )}
          {problem && <Problem text={problem} />}
        </ActionPopup>
      )}
      {shown === "folders" && (
        <Dialog title={`move ${node.name} to`} close={close}>
          {desk.foldersFor(node).map(({ folder, isHere }) => (
            <button
              key={folder.id}
              type="button"
              disabled={busy || isHere}
              title={isHere ? "It is here now" : undefined}
              style={{ "--depth": folder.depth + 1 } as React.CSSProperties}
              onClick={() => act(() => desk.commands.move(node, folder))}
            >
              {folder.name || "/"}
            </button>
          ))}
          {problem && <Problem text={problem} />}
        </Dialog>
      )}
    </span>
  );
}
