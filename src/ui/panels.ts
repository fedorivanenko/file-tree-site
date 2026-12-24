// What is open in an entry besides its text. At most one thing on the whole page.
import { useMemo, useState } from "react";

/** The history, its name for writing, or its text if that is new and should get the cursor. */
export type Panel = "history" | "name" | "text";

/** What was just deleted, as long as that can be undone right away. */
type Removed = { id: string; name: string; url: string; wasOpen: boolean };

export type Panels = ReturnType<typeof usePanels>;

export function usePanels() {
  const [shown, setShown] = useState<{ panel: Panel; id: string } | null>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  return useMemo(
    () => ({
      isOpen: (panel: Panel, { id }: { id: string }) => shown?.panel === panel && shown.id === id,
      open: (panel: Panel, id: string) => setShown({ panel, id }),
      close: () => setShown(null),
      removed,
      setRemoved,
    }),
    [shown, removed],
  );
}
