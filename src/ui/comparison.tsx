import { useEffect, useState } from "react";
import { compareText } from "../server/api.ts";
import { useAction } from "./action.ts";
import { Dialog } from "./dialog.tsx";
import { Problem } from "./problem.tsx";
import { TextButton } from "./text-button.tsx";

type Props = { id: string /** An earlier version, or what is published. */; version?: number };

export function CompareButton(props: Props) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <TextButton label="compare" onClick={() => setOpen(true)} />
      {isOpen && <Comparison {...props} close={() => setOpen(false)} />}
    </>
  );
}

export function Comparison({ id, version = 0, close }: Props & { close: () => void }) {
  const [pair, setPair] = useState<{ before: string; after: string } | null>(null);
  const { problem, run } = useAction();
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when it opens
  useEffect(() => {
    run(() => compareText({ data: { id, version } })).then((read) => read && setPair(read.value));
  }, []);
  return (
    <Dialog title="Compare saved text" close={close} size="wide">
      <div className="comparison">
        {problem ? <Problem text={problem} /> : pair ? <Changes {...pair} label={version ? "Revision " + version : "Published"} /> : "Loading saved text…"}
      </div>
    </Dialog>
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
