import { labels as copyLabels } from "./labels.ts";
import { useEffect, useState } from "react";

const key = "tree-reading";
type Mark = { address: string; y: number };
export function Bookmark() {
  const [mark, setMark] = useState<Mark | null>(null);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      if (saved && typeof saved.address === "string" && new URL(saved.address, location.origin).origin === location.origin && Number.isFinite(saved.y)) {
        setMark(saved);
        if (sessionStorage.getItem(key) === saved.address) {
          sessionStorage.removeItem(key);
          if (saved.address === location.pathname + location.search) requestAnimationFrame(() => requestAnimationFrame(() => scrollTo(0, saved.y)));
        }
      }
    } catch {
      setFeedback("Storage unavailable");
    }
  }, []);
  const update = (next: Mark | null) => {
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setMark(next);
      setFeedback(next ? "Saved on this device" : "Cleared");
    } catch {
      setFeedback("Storage unavailable");
    }
  };
  return (
    <span>
      {" "}
      <button type="button" onClick={() => update({ address: location.pathname + location.search, y: scrollY })}>
        [{copyLabels.save}]
      </button>
      {mark && (
        <>
          {" "}
          <button
            type="button"
            onClick={() => {
              sessionStorage.setItem(key, mark.address);
              location.assign(mark.address);
            }}
          >
            [{copyLabels.resume}]
          </button>
          <button type="button" onClick={() => update(null)}>
            [{copyLabels.forget}]
          </button>
        </>
      )}
      <span role="status">{feedback}</span>
    </span>
  );
}
