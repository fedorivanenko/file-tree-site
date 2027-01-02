import { type Spot, useBesideText } from "./beside-text.ts";
import { TextButton } from "./text-button.tsx";

/** The middle of the line that the cursor is in, where the text starts. */
function besideLine(text: HTMLElement, { focusNode, focusOffset, isCollapsed }: Selection): Spot | null {
  if (!focusNode || !isCollapsed) return null;
  let block = focusNode instanceof HTMLElement ? focusNode : focusNode.parentElement;
  const isInObject = block?.closest("[data-pt-spacer]");
  while (block && block.parentElement !== text) block = block.parentElement;
  if (!block || block.matches("table, pre")) return null;
  const { left } = text.getBoundingClientRect();
  const range = document.createRange();
  range.setStart(focusNode, focusOffset);
  const cursor = isInObject ? undefined : range.getClientRects()[0];
  if (cursor?.height) return { top: cursor.top + cursor.height / 2, left };
  // Empty lines and pictures have no letters to measure.
  return { top: block.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(block).lineHeight) / 2, left };
}

/** Beside the line that the cursor is in. With keys, a slash in an empty line does the same. */
export function AddMedia({ onAdd }: { onAdd: () => void }) {
  const spot = useBesideText(besideLine);
  if (!spot) return null;
  return (
    // The focus stays in the text, which is where the picture goes.
    <TextButton
      label="+"
      className="add-media"
      style={spot}
      tabIndex={-1}
      aria-label="Add an image, video, sound or HTML file"
      title="Add an image, video, sound or HTML file"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onAdd}
    />
  );
}
