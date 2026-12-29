// Uploads files, for a text or into a folder, one batch after the other.
import { useRef, useState } from "react";
import { sendFile } from "./upload.ts";

/** "/media/red-car-2.png" → "red car" */
export const describe = (url: string) =>
  url
    .replace(/^.*\/|\.[^.]*$/g, "")
    .replace(/-\d+$/, "")
    .replaceAll("-", " ");

/** `folder` is the path of a folder, or MEDIA for what belongs to a text. */
export function useUploads(folder: string, largest: number, onDone: (urls: string[]) => void) {
  const [progress, setProgress] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const queue = useRef(Promise.resolve());
  const latest = useRef(onDone);
  latest.current = onDone;

  const send = async (files: File[]) => {
    const urls: string[] = [];
    setProblem(null);
    for (const [at, file] of files.entries()) {
      const label = `uploading ${file.name}${files.length > 1 ? ` (${at + 1} of ${files.length})` : ""}`;
      setProgress(label);
      const sent = await sendFile(folder, file, largest, (percent) => setProgress(`${label} ${percent}%`)).catch(() => null);
      if (sent?.ok) urls.push(sent.value);
      else setProblem(sent ? sent.problem : `${file.name} was not uploaded. Check your connection and try again.`);
    }
    setProgress(null);
    if (urls.length) latest.current(urls);
  };
  const upload = (files: File[]) => {
    if (files.length) queue.current = queue.current.then(() => send(files));
  };
  return { progress, problem, upload };
}
