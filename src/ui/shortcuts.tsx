export function Shortcuts({ search, editor }: { search: boolean; editor: boolean }) {
  return (
    <>
      <button type="button" popoverTarget="shortcuts" aria-label="Keyboard shortcuts" title="Keyboard shortcuts">
        [?]
      </button>
      <aside id="shortcuts" popover="auto" aria-label="Keyboard shortcuts">
        <strong>Keyboard shortcuts</strong>
        <p>On a row, ↑ and ↓ move, → opens or enters, ← closes or goes up. Home and End jump to the first and last rows.</p>
        {search && (
          <p>
            <kbd>/</kbd> focuses search. Use ↑ and ↓ to move through results and Enter to open one. Esc clears the query or leaves the empty field.
          </p>
        )}
        {editor && (
          <p>
            Cmd+E or Ctrl+E switches between editing and preview. Click text to edit. Esc or clicking elsewhere saves it as a draft. Type / on an empty line for
            the gallery. Cmd+click or Ctrl+click follows a link.
          </p>
        )}
        <button type="button" popoverTarget="shortcuts" popoverTargetAction="hide">
          [close]
        </button>
      </aside>
    </>
  );
}
