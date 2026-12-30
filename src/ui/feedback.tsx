import { useEffect, useState } from "react";
import { Notice } from "./notice.tsx";
export function announce(text: string) {
  window.dispatchEvent(new CustomEvent("site-feedback", { detail: text }));
}
export function Feedback() {
  const [text, setText] = useState("");
  useEffect(() => {
    let timer = 0;
    const show = (e: Event) => {
      setText((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setText(""), 2800);
    };
    addEventListener("site-feedback", show);
    return () => {
      clearTimeout(timer);
      removeEventListener("site-feedback", show);
    };
  }, []);
  return (
    // Always there, or screen readers would miss the first one.
    <div role="status">{text && <Notice>{text}</Notice>}</div>
  );
}
