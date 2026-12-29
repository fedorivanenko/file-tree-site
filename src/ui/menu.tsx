// What can be done with an entry as a whole: a menu beside its row, or a sheet at the bottom of a phone.
import { useLayoutEffect, useRef, useState } from "react";
import type { EditorNode } from "../content/tree.ts";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { useDismiss } from "./dismiss.ts";
import { copyLink, summonKeyboard } from "./input.ts";
import { Problem } from "./problem.tsx";

/** The toolbar covers the end of the window. */
const COVERED = 60;

export function Menu({ node, desk, onFill }: { node: EditorNode; desk: Desk; onFill?: () => void }) {
  const { busy, problem, setProblem, run } = useAction();
  const [shown, setShown] = useState<"actions" | "folders" | null>(null);
  const [isAsking, setAsking] = useState(false);
  const [isAbove, setAbove] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLSpanElement>(null);

  const close = () => {
    // The focus would be lost with the button that has it.
    if (list.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
    setShown(null);
    setAsking(false);
    setProblem(null);
  };
  useDismiss(shown !== null, box, close);

  useLayoutEffect(() => {
    if (!shown || !list.current || !button.current) return;
    const { height } = list.current.getBoundingClientRect();
    const { top, bottom } = button.current.getBoundingClientRect();
    setAbove(bottom + height > innerHeight - COVERED && top > height);
    if (shown === "folders") list.current.focus({ preventScroll: true });
  }, [shown]);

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
    // The keyboard has Esc and the buttons.
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: see above
    <span
      className="actions"
      data-tool=""
      ref={box}
      data-open={shown !== null || undefined}
      onClick={(event) => event.target === event.currentTarget && close()}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={shown !== null}
        aria-label={`Actions for ${node.name || "the front page"}`}
        onClick={() => (shown ? close() : setShown("actions"))}
      >
        […]
      </button>
      {shown && (
        <span className="menu" ref={list} tabIndex={-1} data-above={isAbove || undefined}>
          <strong>{shown === "folders" ? `move ${node.name} to` : node.name || "front page"}</strong>
          {node.state.published && can.move && <span className="immediate">Renaming, moving, hiding or deleting changes the public site immediately.</span>}
          {shown === "actions" && (
            <>
              {can.move &&
                tool("rename", () => {
                  summonKeyboard();
                  leave(() => desk.commands.startNaming(node))();
                })}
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
        </span>
      )}
    </span>
  );
}
