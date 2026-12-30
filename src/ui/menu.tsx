import { Fragment, useRef, useState } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { ActionPopup } from "./action-popup.tsx";
import type { Desk } from "./editor-session.ts";
import { Dialog } from "./dialog.tsx";
import { copyLink, summonKeyboard } from "./input.ts";
import { Problem } from "./problem.tsx";

export function Menu({ node, desk, onFill }: { node: EditorNode; desk: Desk; onFill?: () => void }) {
  const { busy, problem, setProblem, run } = useAction();
  const [shown, setShown] = useState<"actions" | "folders" | "metadata" | null>(null);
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
  const tool = (name: string, onClick: () => void, title?: string) => (
    <button type="button" disabled={busy} onClick={onClick} title={title} data-danger={/delete|hide/.test(name) || undefined}>
      {name}
    </button>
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
                {node.kind === "folder" ? " and everything inside it" : ""} to trash?{node.state.published && " Visitors lose it immediately."}
              </span>
              {tool("delete", () => act(() => desk.commands.remove(node)))}
              {/* biome-ignore lint/a11y/noAutofocus: the button that had the focus is gone */}
              <button type="button" autoFocus onClick={() => setAsking(false)}>
                cancel
              </button>
            </Fragment>
          ) : (
            <Fragment key="actions">
              {can.move &&
                tool(
                  "rename",
                  () => {
                    summonKeyboard();
                    leave(() => desk.commands.startNaming(node))();
                  },
                  atOnce,
                )}
              {can.write && node.url !== "/" && tool("metadata", () => setShown("metadata"))}
              {can.move && tool("move", () => setShown("folders"), atOnce)}
              {node.state.published
                ? can.hide && tool("hide", () => act(() => desk.commands.hide(node)), atOnce)
                : can.publish && tool("publish", () => act(() => desk.commands.publish(node)), "Visitors see it from then on")}
              {onFill && tool("pop-up", leave(onFill), "Open in a pop-up")}
              {desk.features.copyLink &&
                tool("copy link", async () => {
                  if (await copyLink(node.url)) close();
                  else setProblem("The browser did not allow copying.");
                })}
              {can.history &&
                tool(
                  "history",
                  leave(() => desk.commands.openHistory(node)),
                )}
              {can.move && tool("delete", () => setAsking(true))}
            </Fragment>
          )}
          {problem && <Problem text={problem} />}
        </ActionPopup>
      )}
      {shown && shown !== "actions" && (
        <Dialog key={shown} title={shown === "folders" ? `move ${node.name} to` : node.name || "front page"} close={close}>
          {shown === "metadata" && (
            <form
              className="site-meta"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                void act(() => desk.commands.setPageMetadata(node.id, node.state.edits, String(form.get("title")), String(form.get("description"))));
              }}
            >
              <label>
                Page title
                <input name="title" maxLength={200} defaultValue={node.pageMeta?.title} placeholder={node.title} />
              </label>
              <label>
                Description
                <textarea name="description" rows={3} maxLength={1000} defaultValue={node.pageMeta?.description} placeholder={node.summary} />
              </label>
              <button type="submit" disabled={busy}>
                [save draft]
              </button>
            </form>
          )}
          {shown === "folders" &&
            desk.foldersFor(node).map(({ folder, isHere }) => (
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
