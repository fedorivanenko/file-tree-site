import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { createEntry } from "../server/api.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./desk.ts";
import { Problem } from "./problem.tsx";

/** The last row of a folder, which turns into a field for the name of something new. */
export function NewRow({ folder, depth, desk }: { folder: string; depth: number; desk: Desk }) {
  const router = useRouter();
  const { busy, problem, setProblem, run } = useAction();
  const [name, setName] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const isNaming = name !== null;
  useEffect(() => {
    if (isNaming) field.current?.focus();
  }, [isNaming]);

  const stop = () => {
    setName(null);
    setProblem(null);
  };
  const create = async () => {
    const text = name?.trim();
    if (!text || busy) return;
    const path = folder + text;
    const created = await run(() => createEntry({ data: { path } }), false);
    if (!created) return;
    stop();
    desk.onCreated({ ...created.value, isFolder: path.endsWith("/") });
    await router.invalidate();
  };

  return (
    <li className="new" style={{ "--depth": depth } as React.CSSProperties}>
      {isNaming ? (
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <label className="entry">
            <span>[+]</span>
            <input
              ref={field}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                stop();
              }}
              onBlur={() => !name && stop()}
              aria-label={`Name of the new file or folder in /${folder}`}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
            />
          </label>
          <span className="summary">{problem ? <Problem text={problem} /> : "Enter to create, end with / for a folder"}</span>
        </form>
      ) : (
        <button type="button" className="row" onClick={() => setName("")} aria-label={`New file or folder in /${folder}`}>
          <span className="entry">[+ file]</span>
        </button>
      )}
    </li>
  );
}
