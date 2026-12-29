import { useEffect, useState } from "react";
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
    <span className={text ? "notice" : undefined} role="status">
      {text}
    </span>
  );
}
