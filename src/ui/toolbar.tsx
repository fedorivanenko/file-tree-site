import { useState } from "react";
import { Dialog } from "./dialog.tsx";
import { template } from "./template.ts";
import { canManage } from "../auth/roles.ts";
import type { SiteData } from "../server/api.ts";
import { logOut } from "./login.ts";
import { Problem } from "./problem.tsx";
import { TextButton } from "./text-button.tsx";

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
        <p>
          <Problem text={problem} />
        </p>
      )}
      <div>
        <TextButton
          label={action}
          aria-label={action}
          disabled={busy}
          onClick={onSwitch}
          title={`Cmd+${template.keys.edit.toUpperCase()} or Ctrl+${template.keys.edit.toUpperCase()}`}
        />
        <a href="/admin" title={canManage(viewer.role) ? "People, apps and trash" : "Apps and trash"}>
          [{canManage(viewer.role) ? "admin" : "trash"}]
        </a>
        <TextButton label="…" aria-haspopup="dialog" aria-expanded={isOpen} onClick={() => setOpen(true)} aria-label="Account" title="Account" />
      </div>
      {isOpen && (
        <Dialog title="Account" close={() => setOpen(false)}>
          <p>
            {viewer.name} ({viewer.role})
          </p>
          <TextButton label="log out" onClick={logOut} />
        </Dialog>
      )}
    </aside>
  );
}
