import { labels as copyLabels } from "./labels.ts";
import { template } from "./template.ts";
export function Shortcuts({ search, editor }: { search: boolean; editor: boolean }) {
  return (
    <>
      <button type="button" popoverTarget="shortcuts" aria-label={copyLabels.shortcuts} title={copyLabels.shortcuts}>
        [?]
      </button>
      <aside id="shortcuts" popover="auto" aria-label={copyLabels.shortcuts}>
        <strong>{copyLabels.shortcuts}</strong>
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
            clicking elsewhere saves it as a draft. Type / on an empty line for the gallery. Cmd+click or Ctrl+click follows a link.
          </p>
        )}
        {editor && (
          <>
            <strong>Editing</strong>
            <p>Use [+ file] or [+ folder] to add an entry. Open draft or edited to compare changes and publish. Preview includes saved drafts.</p>
            <p>Drag a name onto a folder or choose [move] in […]. Moves and renames go live immediately.</p>
          </>
        )}
        <button type="button" popoverTarget="shortcuts" popoverTargetAction="hide">
          [{copyLabels.close}]
        </button>
      </aside>
    </>
  );
}
