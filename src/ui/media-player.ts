// The controls of videos and sounds, in words and lines like the rest of the page: [play] 0:01 / 0:16 ────── ↓
// Texts are HTML that React doesn't look into, so this is an element of its own; see content/render.ts.
// The browser's player is inside it, for pages without scripts.
import type { DetailedHTMLProps, HTMLAttributes } from "react";
import { icons } from "./icons.ts";
import { labels } from "./labels.ts";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "media-player": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { class?: string };
    }
  }
}

const STYLE = `
:host { display: block; }
div { flex: none; display: flex; gap: 1ch; height: var(--row); color: var(--muted); white-space: nowrap; }
button { min-width: 7ch; padding: 0; border: 0; background: none; color: var(--strong); font: inherit; text-align: left; cursor: pointer; }
a { flex: none; color: var(--strong); }
svg { display: block; width: 2ch; height: var(--row); fill: currentColor; }
slot + div { margin-top: var(--row); }
.icon { min-width: 0; }
:is(a, button):hover { background: var(--hover); }
input {
  flex: 1; min-width: 0; height: 100%; margin: 0; cursor: pointer; appearance: none;
  background: linear-gradient(to right, var(--strong) var(--at, 0%), var(--line) 0) center / 100% 1px no-repeat;
}
input::-webkit-slider-thumb { appearance: none; width: 1ch; height: 1ch; border: 0; border-radius: 0; background: var(--strong); }
input::-moz-range-thumb { width: 1ch; height: 1ch; border: 0; border-radius: 0; background: var(--strong); }
:focus-visible { outline: 2px solid var(--strong); outline-offset: 2px; }
.problem { color: var(--alert); }
`;

const format = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** What the controls do themselves, and the text around them in the editor should not. */
const OWN_KEYS = /^( |Enter|Arrow\w+|Home|End|Page\w+)$/;

function createIcon(name: "download" | "full") {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 -960 960 960");
  icon.ariaHidden = "true";
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", icons[name]);
  icon.appendChild(shape);
  return icon;
}

/** With the controls, which iPhones can't do: they only show their own player. */
function toggleFullScreen(host: HTMLElement, video: HTMLVideoElement & { webkitEnterFullscreen?: () => void }) {
  if (document.fullscreenElement === host) document.exitFullscreen();
  else if (host.requestFullscreen) host.requestFullscreen().catch(() => {});
  else video.webkitEnterFullscreen?.();
}

function connect(host: HTMLElement) {
  const media = host.querySelector<HTMLMediaElement>("video, audio");
  if (!media || host.shadowRoot) return;
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = STYLE;
  const controls = document.createElement("div");
  controls.role = "group";
  controls.ariaLabel = media.ariaLabel || decodeURIComponent(media.src.replace(/^.*\//, ""));
  const file = document.createElement("a");
  file.href = media.src;
  file.download = "";
  file.ariaLabel = file.title = labels.download;
  file.appendChild(createIcon("download"));
  const button = document.createElement("button");
  button.type = "button";
  const time = document.createElement("span");
  const line = document.createElement("input");
  line.type = "range";
  line.min = "0";
  line.step = "any";
  line.ariaLabel = labels.position;
  const full = document.createElement("button");
  full.type = "button";
  full.className = "icon";
  full.ariaLabel = full.title = labels.fullScreen;
  full.appendChild(createIcon("full"));
  const isVideo = media instanceof HTMLVideoElement;
  for (const part of isVideo ? [button, time, line, full, file] : [button, time, line, file]) controls.appendChild(part);
  // A sound has nothing to see. Without a place here, its own player is not shown.
  for (const part of isVideo ? [style, document.createElement("slot"), controls] : [style, controls]) root.appendChild(part);

  const show = () => {
    const { currentTime, duration, paused, error } = media;
    // Unknown until the start of the file is there, and endless for some.
    const length = Number.isFinite(duration) ? duration : 0;
    const label = paused || error ? labels.play : labels.pause;
    button.textContent = `[${label}]`;
    button.ariaLabel = label;
    time.className = error ? "problem" : "";
    time.textContent = error ? labels.unplayable : format(currentTime) + (length ? ` / ${format(length)}` : "");
    line.disabled = !length || error !== null;
    line.max = String(length || 1);
    line.value = String(currentTime);
    line.ariaValueText = format(currentTime);
    line.style.setProperty("--at", `${length ? (100 * currentTime) / length : 0}%`);
  };
  for (const type of ["play", "pause", "ended", "timeupdate", "seeking", "durationchange", "error", "emptied"]) media.addEventListener(type, show);
  // It says itself why it can't play.
  const toggle = () => {
    if (!media.paused && !media.error) return media.pause();
    if (media.error) {
      // The connection may be back. It goes on from where it was.
      const at = media.currentTime;
      media.load();
      if (at) media.addEventListener("loadedmetadata", () => void (media.currentTime = at), { once: true });
    }
    media.play().catch(() => {});
  };
  button.addEventListener("click", toggle);
  if (isVideo) {
    media.controls = false;
    full.addEventListener("click", () => toggleFullScreen(host, media));
    // While a text is being written, a click selects the video.
    media.addEventListener("click", () => media.closest("[contenteditable]") || toggle());
  }
  line.addEventListener("input", () => {
    // Not to the very end: some browsers then ask for what comes after the file, and take the answer for a failure.
    media.currentTime = Math.max(0, Math.min(Number(line.value), media.duration - 0.1));
    show();
  });
  for (const control of [file, full, button, line]) {
    for (const type of ["pointerdown", "mousedown", "click"]) control.addEventListener(type, (event) => event.stopPropagation());
    control.addEventListener("keydown", (event) => OWN_KEYS.test((event as KeyboardEvent).key) && event.stopPropagation());
  }
  show();
}

/** Only once React has compared the page with what the server sent, which this changes. */
export function definePlayer() {
  if (customElements.get("media-player")) return;
  customElements.define(
    "media-player",
    class extends HTMLElement {
      connectedCallback() {
        connect(this);
      }
    },
  );
}
