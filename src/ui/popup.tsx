import { type ReactNode, useRef } from "react";
import { type Spot, useBesideText } from "./beside-text.ts";

type Props = {
  label: string;
  /** How wide it is, in pixels, so that it stays beside the text. */
  width: number;
  /** Whether it belongs to what is selected now. */
  isFor: (selection: Selection) => boolean;
  children: ReactNode;
};

/** The room that one needs above a line. */
const ROOM = 48;
const GAP = 4;

/** What opens over the cursor or selected text, inside an editor. Without room, it opens below. */
export function Popup({ label, width, isFor, children }: Props) {
  const popup = useRef<HTMLDivElement>(null);
  const spot = useBesideText((_, selection): Spot | null => {
    if (!isFor(selection)) return null;
    const lines = [...selection.getRangeAt(0).getClientRects()].filter(({ height }) => height);
    if (!lines.length) return null;
    const [first] = lines;
    // Phones show a menu of their own above it.
    const fits = first.top > ROOM && !matchMedia("(pointer: coarse)").matches;
    return {
      top: fits ? first.top - GAP : Math.max(...lines.map(({ bottom }) => bottom)) + GAP,
      left: first.left,
      isAbove: fits,
    };
  }, popup);
  if (!spot) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms
    <div
      ref={popup}
      className="popup"
      role="group"
      aria-label={label}
      data-above={spot.isAbove || undefined}
      style={{ top: spot.top, left: `max(0px, min(${spot.left}px, 100% - ${width}px))` }}
    >
      {children}
    </div>
  );
}
