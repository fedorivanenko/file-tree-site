import { useState } from "react";
import { Dialog } from "./dialog.tsx";
import { template } from "./template.ts";
import { canManage } from "../auth/roles.ts";
import type { SiteData } from "../server/api.ts";
import { logOut } from "./login.ts";

type Props = {
  viewer: NonNullable<SiteData["viewer"]>;
  isPreview: boolean;
  busy: boolean;
  problem: string | null;
  onSwitch: () => void;
};

export function Toolbar({ viewer, isPreview, busy, problem, onSwitch }: Props) {
  const [isOpen, setOpen] = useState(false);
  const action = isPreview ? "edit" : "preview";
  return (
    <aside className="toolbar" data-tool="" aria-label="Site tools">
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div>
        <button
          type="button"
          aria-label={action}
          disabled={busy}
          onClick={onSwitch}
          title={`Cmd+${template.keys.edit.toUpperCase()} or Ctrl+${template.keys.edit.toUpperCase()}`}
        >
          [{action}]
        </button>
        <a href="/admin" title={canManage(viewer.role) ? "People, apps and trash" : "Apps and trash"}>
          [{canManage(viewer.role) ? "admin" : "trash"}]
        </a>
        <button type="button" aria-haspopup="dialog" aria-expanded={isOpen} onClick={() => setOpen(true)} aria-label="Account" title="Account">
          […]
        </button>
      </div>
      {isOpen && (
        <Dialog title="Account" close={() => setOpen(false)}>
          <p>
            {viewer.name} ({viewer.role})
          </p>
          <button type="button" onClick={logOut}>
            [log out]
          </button>
        </Dialog>
      )}
    </aside>
  );
}
