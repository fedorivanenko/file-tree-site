// The badge in the corner, for people who are logged in. It says what they see, and opens a menu.
import { useState } from "react";
import { canManage } from "../auth/roles.ts";
import type { SiteData } from "../server/api.ts";
import { ActionPopup, useOpener } from "./action-popup.tsx";
import { logOut } from "./login.ts";
import { Notice } from "./notice.tsx";
import { PopupButton } from "./popup-box.tsx";
import { Problem } from "./problem.tsx";
import { template } from "./template.ts";

type Props = {
  viewer: NonNullable<SiteData["viewer"]>;
  isPublished: boolean;
  /** How many entries visitors don't see like this yet. */
  drafts: number;
  busy: boolean;
  problem: string | null;
  onSwitch: () => void;
  onDrafts: () => void;
};

/** Only asked in the open menu, which is never made on the server. */
const shortcut = () => (/Mac|iP/.test(navigator.platform) ? "⌘" : "Ctrl+") + template.keys.edit.toUpperCase();

export function Toolbar({ viewer, isPublished, drafts, busy, problem, onSwitch, onDrafts }: Props) {
  const [isOpen, setOpen] = useState(false);
  const close = () => setOpen(false);
  const opener = useOpener(isOpen, () => setOpen(true), close);
  const row = (label: string, value: string, onClick: () => void, disabled?: boolean) => (
    <PopupButton
      label={label}
      disabled={disabled}
      onClick={() => {
        close();
        onClick();
      }}
    >
      <span>{label}</span>
      <span>{value}</span>
    </PopupButton>
  );
  return (
    <aside className="toolbar" data-tool="" aria-label="Site tools">
      {problem && (
        <Notice>
          <Problem text={problem} />
        </Notice>
      )}
      <button type="button" className="badge" data-published={isPublished || undefined} aria-busy={busy} {...opener}>
        <span>{isPublished ? "published" : "editing"}</span>
        {drafts > 0 && <span className="draft">{drafts === 1 ? "1 draft" : `${drafts} drafts`}</span>}
      </button>
      {isOpen && (
        <ActionPopup label="Site menu" opener={opener.ref} close={close} isMenu>
          {row(isPublished ? "edit" : "view published", shortcut(), onSwitch, busy)}
          {drafts > 0 && row("drafts", String(drafts), onDrafts)}
          <a href="/admin" title={canManage(viewer.role) ? "People, apps and trash" : "Apps and trash"}>
            <span>{canManage(viewer.role) ? "admin" : "trash"}</span>
            <span aria-hidden="true">→</span>
          </a>
          {row("log out", `${viewer.name} (${viewer.role})`, logOut)}
        </ActionPopup>
      )}
    </aside>
  );
}
