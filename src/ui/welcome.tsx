import { useEffect, useState } from "react";
export function Welcome({ user }: { user: string }) {
  const [show, setShow] = useState(false);
  const key = "editor-guide-" + user;
  useEffect(() => {
    try {
      setShow(!localStorage.getItem(key));
    } catch {
      setShow(true);
    }
  }, [key]);
  if (!show) return null;
  return (
    <aside aria-label="Getting started">
      <strong>Your first edit</strong>
      <p>
        Click a note, then click its text to write. Look for “saved” before leaving. Open the orange draft or edited button to compare changes. Editors can
        publish there. Preview shows saved drafts.
      </p>
      <p>Use [+ file] for a new note. To move an entry, drag its name to a folder or use Move in its row menu. Renames and moves take effect immediately.</p>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.setItem(key, "seen");
          } catch {}
          setShow(false);
        }}
      >
        [got it]
      </button>
    </aside>
  );
}
