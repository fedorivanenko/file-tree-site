// What can be done with an entry as a whole: a menu beside its row, or a sheet at the bottom of a phone.
import { useLayoutEffect, useRef, useState } from "react";
import { canPublish } from "../auth/roles.ts";
import { parentOf } from "../content/paths.ts";
import type { Node } from "../content/tree.ts";
import { hideEntry, publishEntry, type Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { type Desk, mayMove, summonKeyboard } from "./desk.ts";
import { useDismiss } from "./dismiss.ts";
import { Problem } from "./problem.tsx";

/** The toolbar covers the end of the window. */
const COVERED = 60;

export function Menu({ node, desk }: { node: Node; desk: Desk }) {
  const { busy, problem, setProblem, run } = useAction();
  const [shown, setShown] = useState<"actions" | "folders" | null>(null);
  const [isAsking, setAsking] = useState(false);
  const [isAbove, setAbove] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  // The counter may go up while the text is saved.
  const latest = useRef(node);
  latest.current = node;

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

  const isTop = node.path === "";
  const canMove = !isTop && mayMove(node, desk);
  const isEditor = canPublish(desk.viewer.role);
  const isText = node.kind === "folder" || node.kind === "note";
  if (node.id === "feed" || !(canMove || isEditor || isText)) return null;

  const act = async (request: () => Promise<Result<unknown>>, refresh = true) => {
    if (busy || !(await desk.finish())) return;
    if (await run(request, refresh)) close();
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
  const remove = () => act(() => desk.remove(node), false);

  return (
    // The keyboard has Esc and the buttons.
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: see above
    <span className="actions" ref={box} data-open={shown !== null || undefined} onClick={(event) => event.target === event.currentTarget && close()}>
      <button ref={button} type="button" aria-expanded={shown !== null} aria-label={`Actions for ${node.name || "the front page"}`} onClick={() => (shown ? close() : setShown("actions"))}>
        […]
      </button>
      {shown && (
        <span className="menu" ref={list} tabIndex={-1} data-above={isAbove || undefined}>
          <strong>{shown === "folders" ? `move ${node.name} to` : node.name || "front page"}</strong>
          {shown === "actions" && (
            <>
              {canMove &&
                tool("rename", () => {
                  summonKeyboard();
                  leave(() => desk.startNaming(node))();
                })}
              {canMove && tool("move", () => setShown("folders"))}
              {isEditor &&
                !isTop &&
                (node.published
                  ? tool("hide", () => act(() => hideEntry({ data: { id: node.id } })))
                  : tool("publish", () => act(() => publishEntry({ data: { id: node.id, edits: latest.current.edits } }))))}
              {isText && tool("history", leave(() => desk.openHistory(node)))}
              {/* Only editors can take things out of the trash again, so the others are asked first. */}
              {canMove && tool(isAsking ? "really delete?" : "delete", isEditor || isAsking ? remove : () => setAsking(true))}
            </>
          )}
          {shown === "folders" &&
            [{ id: "", path: "", name: "/", depth: -1 }, ...desk.folders]
              // A folder can't move into itself.
              .filter(({ path }) => !(node.kind === "folder" && path.startsWith(node.path)))
              .map(({ id, path, name, depth }) => (
                <button
                  key={id}
                  type="button"
                  disabled={busy || path === parentOf(node.path)}
                  title={path === parentOf(node.path) ? "It is here now" : undefined}
                  style={{ "--depth": depth + 1 } as React.CSSProperties}
                  onClick={() => act(() => desk.move(node, path), false)}
                >
                  {name}
                </button>
              ))}
          {problem && <Problem text={problem} />}
        </span>
      )}
    </span>
  );
}
