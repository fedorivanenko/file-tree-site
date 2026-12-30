import { useState } from "react";
import { compareText } from "../server/api.ts";
import { useAction } from "./action.ts";
import { Dialog } from "./dialog.tsx";

export function Comparison({ id, version = 0 }: { id: string; version?: number }) {
  const [isOpen, setOpen] = useState(false);
  const [pair, setPair] = useState<{ before: string; after: string } | null>(null);
  const { busy, problem, run } = useAction();
  const show = async () => {
    setPair(null);
    setOpen(true);
    const result = await run(() => compareText({ data: { id, version } }));
    if (result) setPair(result.value);
  };
  return (
    <>
      <button type="button" disabled={busy} onClick={show}>
        [compare]
      </button>
      {isOpen && (
        <Dialog title="Compare saved text" close={() => setOpen(false)} size="wide">
          <div className="comparison">
            {problem ?? (pair ? <Changes {...pair} label={version ? "Revision " + version : "Published"} /> : "Loading saved text…")}
          </div>
        </Dialog>
      )}
    </>
  );
}

function Changes({ before, after, label }: { before: string; after: string; label: string }) {
  if (before === after) return <p>No text changes.</p>;
  let start = 0,
    end = 0;
  while (start < before.length && before[start] === after[start]) start++;
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return (
    <>
      <p>{label}</p>
      <pre>
        {before.slice(0, start)}
        <del>{before.slice(start, before.length - end)}</del>
        {before.slice(before.length - end)}
      </pre>
      <p>Latest saved draft</p>
      <pre>
        {after.slice(0, start)}
        <ins>{after.slice(start, after.length - end)}</ins>
        {after.slice(after.length - end)}
      </pre>
    </>
  );
}
