import { Outline } from "./outline.tsx";
// One note, image, video or HTML file that fills the window. What it is stands in the address.
import { useLayoutEffect, useRef } from "react";
import { baseOf, isMedium, nameOf, PAGE, VIDEO } from "../content/paths.ts";
import type { Node } from "../content/tree.ts";
import { Metadata } from "./row.tsx";

export function Full({ url, node, onClose }: { url: string; node?: Node; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const isClosed = useRef(false);
  const close = () => {
    if (isClosed.current) return;
    isClosed.current = true;
    onClose();
  };

  // The server sends it open, so that it is there before the scripts are. Only scripts can put it
  // above the page, where the keyboard can't leave it.
  useLayoutEffect(() => {
    const { current } = dialog;
    if (!current) return;
    isClosed.current = false;
    current.removeAttribute("open");
    current.showModal();
    // Before it is gone, so that the focus goes back to where it was.
    return () => {
      isClosed.current = true;
      current.close();
    };
  }, []);

  const path = decodeURIComponent(url).replace(/^\/|\/$/g, "");
  const name = node?.title ?? baseOf(nameOf(path));
  return (
    <dialog
      ref={dialog}
      className="full"
      open
      aria-label={name}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // Some browsers close it themselves on a second Esc. The event can also be late, when it is open again.
      onClose={() => !dialog.current?.open && close()}
    >
      <header>
        <span>{path}</span>
        <button type="button" aria-label="Close" onClick={close}>
          [x]
        </button>
      </header>
      {!isMedium(url) ? (
        <article>
          {node && <Metadata node={node} />}
          {node?.kind === "note" && <Outline key={node.html} />}
          {node && <div className="content prose" dangerouslySetInnerHTML={{ __html: node.html }} />}
        </article>
      ) : VIDEO.test(url) ? (
        // biome-ignore lint/a11y/useMediaCaption: there is no text to show
        <video src={url} aria-label={name} controls playsInline preload="metadata" />
      ) : PAGE.test(url) ? (
        <iframe src={url} title={name} sandbox="allow-scripts" />
      ) : (
        <img src={url} alt={name} />
      )}
    </dialog>
  );
}
