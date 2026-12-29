import { UploadStatus } from "./upload-status.tsx";
import { useEffect, useRef, useState } from "react";
import type { Node } from "../content/tree.ts";
import { useAction } from "./action.ts";
import type { Desk } from "./editor-session.ts";
import { Problem } from "./problem.tsx";
import { canPublish } from "../auth/roles.ts";
import { useUploads } from "./uploads.ts";

/** The last row of a folder, to upload files, or to write the name of something new. */
export function NewRow({ folder, desk }: { folder: Node; desk: Desk }) {
  const { busy, problem, setProblem, run } = useAction();
  const [name, setName] = useState<string | null>(null);
  const [kind, setKind] = useState<"file" | "folder">("file");
  const field = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const hint = canPublish(desk.viewer.role)
    ? "New files go live immediately. A matching name sends the old file to trash and keeps its visibility."
    : "A matching name sends the old file to trash.";
  const uploads = useUploads(folder.path, desk.viewer.largest, desk.commands.showFiles);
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
    const isFolder = kind === "folder" || text.endsWith("/");
    if (await run(() => desk.commands.create(folder, text.replace(/\/$/, ""), isFolder ? "folder" : "note"))) stop();
  };

  return (
    <li className="new" style={{ "--depth": folder.depth + 1 } as React.CSSProperties}>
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
              placeholder={`${kind} name`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                stop();
              }}
              onBlur={() => !name && stop()}
              aria-label={`Name of the new ${kind} in ${folder.url}`}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
            />
          </label>
          <span className="summary">{problem ? <Problem text={problem} /> : `Enter to create ${kind}`}</span>
        </form>
      ) : (
        <div className="row">
          <span className="entry">
            {(["file", "folder"] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => {
                  setKind(type);
                  setName("");
                }}
                aria-label={`New ${type} in ${folder.url}`}
              >
                [+ {type}]
              </button>
            ))}
            <button
              type="button"
              className="upload"
              title={hint}
              disabled={uploads.progress !== null}
              onClick={() => files.current?.click()}
              aria-label={`Upload files into ${folder.url}`}
            >
              [upload]
            </button>
            <input
              ref={files}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                uploads.upload([...(event.target.files ?? [])]);
                // So that the same file can be chosen again.
                event.target.value = "";
              }}
            />
          </span>
          <span className="summary">
            <UploadStatus jobs={uploads} />
            <span className="upload-hint">{hint}</span>
          </span>
        </div>
      )}
    </li>
  );
}
