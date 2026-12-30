import { useState, useEffect } from "react";
import { draftVersion } from "../server/api.ts";
import { TextButton } from "./text-button.tsx";
import type { Store } from "./site-store.ts";
export function SyncNotice({ store, stale, version, save }: { store: Store; stale: boolean; version: string; save: () => Promise<boolean> }) {
  const [remote, setRemote] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setRemote(false);
    const check = async () => {
      const result = await draftVersion().catch(() => null);
      if (!active) return;
      setFailed(!result?.ok);
      if (result?.ok) setRemote(result.value !== version);
    };
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [version]);
  if (!stale && !remote && !failed && !busy) return null;
  const refresh = async () => {
    setBusy(true);
    try {
      if (!(await save())) {
        setFailed(true);
        return;
      }
      await store.reload();
      setFailed(false);
      setRemote(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <p role="status">
      {busy
        ? "Refreshing…"
        : failed
          ? "Couldn’t sync. Check unsaved edits and your connection."
          : stale
            ? "Your change was saved. Other changes may be missing."
            : "Changes are available from another session."}{" "}
      <TextButton label={stale || failed ? "retry sync" : "save and refresh"} disabled={busy} onClick={refresh} />
    </p>
  );
}
