// One note, image, video or HTML file in a dialog. What it is stands in the address.
import { useRef } from "react";
import { based, baseOf, isMedium, nameOf, PAGE, VIDEO } from "../content/paths.ts";
import type { Node } from "../content/tree.ts";
import { Dialog } from "./dialog.tsx";
import { Outline } from "./outline.tsx";
import { Metadata } from "./row.tsx";

export function Viewer({ url, node, onClose }: { url: string; node?: Node; onClose: () => void }) {
  // Closing goes back in the history, and twice would leave the site.
  const isClosed = useRef(false);
  const close = () => {
    if (isClosed.current) return;
    isClosed.current = true;
    onClose();
  };
  const path = decodeURIComponent(url).replace(/^\/|\/$/g, "");
  const name = node?.title ?? baseOf(nameOf(path));
  return (
    <Dialog title={path} close={close} size={isMedium(url) ? "large" : "wide"} isServed>
      {!isMedium(url) ? (
        <article className="viewer">
          {node && <Metadata node={node} />}
          {node?.kind === "note" && <Outline key={node.html} />}
          {node && <div className="content prose" dangerouslySetInnerHTML={{ __html: node.html }} />}
        </article>
      ) : VIDEO.test(url) ? (
        <media-player class="viewer" key={url}>
          {/* biome-ignore lint/a11y/useMediaCaption: there is no text to show */}
          <video src={based(url)} aria-label={name} controls playsInline preload="metadata" />
        </media-player>
      ) : PAGE.test(url) ? (
        <iframe className="viewer" src={based(url)} title={name} sandbox="allow-scripts" />
      ) : (
        <img className="viewer" src={based(url)} alt={name} />
      )}
    </Dialog>
  );
}
