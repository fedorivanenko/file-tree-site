import { useState } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { MenuDialog } from "./menu-dialog.tsx";
import { copyLink, summonKeyboard } from "./input.ts";
import { Problem } from "./problem.tsx";

export function Menu({ node, desk, onFill }: { node: EditorNode; desk: Desk; onFill?: () => void }) {
  const { busy, problem, setProblem, run } = useAction();
  const [shown, setShown] = useState<"actions" | "folders" | "metadata" | null>(null);
  const [isAsking, setAsking] = useState(false);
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
  const tool = (name: string, onClick: () => void) => (
    <button type="button" disabled={busy} onClick={onClick}>
      {name}
    </button>
  );
  const remove = () => act(() => desk.commands.remove(node));

  return (
    <span className="actions" data-tool="" data-open={shown !== null || undefined}>
      <button
        aria-haspopup="dialog"
        type="button"
        aria-expanded={shown !== null}
        aria-label={`Actions for ${node.name || "the front page"}`}
        onClick={() => (shown ? close() : setShown("actions"))}
      >
        […]
      </button>
      {shown && (
        <MenuDialog key={shown} title={shown === "folders" ? `move ${node.name} to` : node.name || "front page"} close={close}>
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
          {shown === "actions" && node.state.published && can.move && (
            <span className="immediate">Renaming, moving, hiding or deleting changes the public site immediately.</span>
          )}
          {shown === "actions" && (
            <>
              {can.move &&
                tool("rename", () => {
                  summonKeyboard();
                  leave(() => desk.commands.startNaming(node))();
                })}
              {can.write && node.url !== "/" && tool("metadata", () => setShown("metadata"))}
              {can.move && tool("move", () => setShown("folders"))}
              {node.state.published
                ? can.hide && tool("hide", () => act(() => desk.commands.hide(node)))
                : can.publish && tool("publish", () => act(() => desk.commands.publish(node)))}
              {onFill && tool("whole window", leave(onFill))}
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
              {/* Only editors can take things out of the trash again, so the others are asked first. */}
              {isAsking && (
                <span role="alert">
                  Move {node.name}
                  {node.kind === "folder" ? " and everything inside it" : ""} to trash? Published content disappears immediately.
                </span>
              )}
              {can.move && tool(isAsking ? "really delete?" : "delete", isAsking ? remove : () => setAsking(true))}
            </>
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
        </MenuDialog>
      )}
    </span>
  );
}
