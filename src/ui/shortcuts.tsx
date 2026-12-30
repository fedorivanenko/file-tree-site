import { useState } from "react";
import { Dialog } from "./dialog.tsx";
import { labels as copyLabels } from "./labels.ts";
import { template } from "./template.ts";
import { TextButton } from "./text-button.tsx";
export function Shortcuts({ search, editor }: { search: boolean; editor: boolean }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <TextButton
        label="?"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setOpen(true)}
        aria-label={copyLabels.shortcuts}
        title={copyLabels.shortcuts}
      />
      {isOpen && (
        <Dialog title={copyLabels.shortcuts} close={() => setOpen(false)}>
          <p>On a row, ↑ and ↓ move, → opens or enters, ← closes or goes up. Home and End jump to the first and last rows.</p>
          {search && (
            <p>
              <kbd>{template.keys.search}</kbd> focuses search. Use ↑ and ↓ to move through results and Enter to open one. Esc clears the query or leaves the
              empty field.
            </p>
          )}
          {editor && (
            <p>
              Cmd+{template.keys.edit.toUpperCase()} or Ctrl+{template.keys.edit.toUpperCase()} switches between editing and preview. Click text to edit. Esc or
              clicking elsewhere saves it as a draft. Click [+] beside a line, or type / on an empty one, for the gallery. Select text to make it italic, bold
              or a link. Cmd+click or Ctrl+click follows a link.
            </p>
          )}
          {editor && (
            <>
              <strong>Editing</strong>
              <p>Use [+ note] or [+ folder] to add an entry. Open draft or edited to compare changes and publish. Preview includes saved drafts.</p>
              <p>Drag a name onto a folder or click the folder with an arrow in […]. Moves and renames go live immediately.</p>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
