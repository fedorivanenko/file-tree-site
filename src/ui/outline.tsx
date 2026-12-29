import { labels as copyLabels } from "./labels.ts";
import { useCallback, useEffect, useRef, useState } from "react";
/** Use the displayed headings, including headings inside a full-window note. */
export function Outline() {
  const ref = useRef<HTMLDetailsElement>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const headings = useCallback(() => [...(ref.current?.nextElementSibling?.querySelectorAll<HTMLElement>("h1,h2,h3,h4") ?? [])], []);
  useEffect(() => {
    setLabels(headings().map((h) => h.textContent ?? ""));
  }, [headings]);
  return (
    <details className="outline" hidden={labels.length < 3} ref={ref}>
      <summary>{copyLabels.outline}</summary>
      <ol>
        {labels.map((label, index) => (
          <li key={index}>
            <button
              type="button"
              onClick={() => {
                const h = headings()[index];
                if (!h) return;
                h.tabIndex = -1;
                h.focus({ preventScroll: true });
                h.scrollIntoView({ block: "start" });
              }}
            >
              {label}
            </button>
          </li>
        ))}
      </ol>
    </details>
  );
}
