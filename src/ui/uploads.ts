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
  const [failed, setFailed] = useState<{ file: File; message: string }[]>([]);
  const [notice, setNotice] = useState("");
  const current = useRef<AbortController | null>(null);
  const queue = useRef(Promise.resolve());
  const latest = useRef(onDone);
  latest.current = onDone;
  function upload(files: File[]) {
    queue.current = queue.current.then(async () => {
      const urls: string[] = [];
      setNotice("");
      for (const file of files) {
        const control = new AbortController();
        current.current = control;
        setProgress("uploading " + file.name);
        const sent = await sendFile(folder, file, largest, control.signal, (percent) => setProgress(file.name + " " + percent + "%")).catch(() => null);
        if (sent?.ok) urls.push(sent.value);
        else
          setFailed((old) => [
            ...old,
            { file, message: control.signal.aborted ? "Cancelled" : (sent?.problem ?? "Connection interrupted. Check the destination before retrying.") },
          ]);
      }
      current.current = null;
      setProgress(null);
      if (urls.length)
        try {
          await latest.current(urls);
          setNotice("Uploaded " + urls.length);
        } catch {
          setNotice("Upload succeeded. Reload to see the files.");
        }
    });
  }
  function dismiss(item: (typeof failed)[number]) {
    setFailed((old) => old.filter((each) => each !== item));
  }
  return {
    progress,
    failed,
    notice,
    clear: () => setNotice(""),
    dismiss,
    retry: (item: (typeof failed)[number]) => {
      dismiss(item);
      upload([item.file]);
    },
    cancel: () => current.current?.abort(),
    upload,
  };
}
