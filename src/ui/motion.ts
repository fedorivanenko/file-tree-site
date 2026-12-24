// Opens and closes an entry: the space for it grows or shrinks smoothly, and
// rows fade in as they come into view. Closing is the same, backwards.
const SHORTEST = 200;
const LONGEST = 340;
const FADE = 160;
const CURVE = [0.2, 0, 0.2, 1] as const;
const EASING = `cubic-bezier(${CURVE})`;

/** When, from 0 to 1, the curve has covered this part of the way. */
function whenAt(part: number) {
  const [x1, y1, x2, y2] = CURVE;
  const along = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  let t = 0;
  while (t < 1 && along(y1, y2, t) < part) t += 0.02;
  return Math.min(1, along(x1, x2, t));
}

const running = new Set<() => void>();

export const isMotionReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Jumps to the end of anything still moving. */
export function settle() {
  for (const finish of [...running]) finish();
}

/** Plays inside an entry that is open now. `onFinish` always runs, once. */
export function play(entry: HTMLDetailsElement, opening: boolean, onFinish: () => void) {
  settle();
  const body = entry.querySelector<HTMLElement>(":scope > div");
  const rows = [...(body?.querySelectorAll(".row, .content, .metadata, .original, .editor") ?? [])].filter((row) =>
    row.checkVisibility(),
  );
  if (!body || !rows.length) return onFinish();
  const { top, height } = body.getBoundingClientRect();
  const duration = Math.min(LONGEST, SHORTEST + height / 5);
  const starts = rows.map((row) => duration * whenAt((row.getBoundingClientRect().top - top) / height));
  const total = Math.max(duration, ...starts.map((start) => start + FADE));
  const move = (element: Element, frames: PropertyIndexedKeyframes, start: number, length: number) =>
    element.animate(frames, {
      duration: length,
      delay: opening ? start : total - start - length,
      direction: opening ? "normal" : "reverse",
      easing: EASING,
      fill: "both",
    });
  const space = move(body, { height: ["0px", `${height}px`], overflow: ["clip", "clip"] }, 0, duration);
  const fades = rows.map((row, index) => move(row, { opacity: [0, 1] }, starts[index], FADE));

  const animations = [space, ...fades];
  const finish = () => {
    if (!running.delete(finish)) return;
    onFinish();
    for (const animation of animations) animation.cancel();
  };
  running.add(finish);
  Promise.all(animations.map((animation) => animation.finished)).then(finish, () => {});
}
