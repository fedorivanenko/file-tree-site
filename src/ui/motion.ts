// Opens and closes an entry one row at a time: rows fade in from the top and
// fade out from the bottom, while the space for them grows or shrinks in step.
const ROW = 45;
const FADE = 184;
const LONGEST = 360;
const EASING = "cubic-bezier(0.2, 0, 0.2, 1)";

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
  const rows = [...(body?.querySelectorAll(".row, .content, .metadata, .original, .tools") ?? [])].filter((row) =>
    row.checkVisibility(),
  );
  if (!body || !rows.length) return onFinish();
  const top = body.getBoundingClientRect().top;
  const heights = rows.map((row) => row.getBoundingClientRect().bottom - top);
  heights[heights.length - 1] = body.offsetHeight;
  heights.unshift(0);

  const duration = Math.min(LONGEST, Math.max(FADE, rows.length * ROW));
  const step = duration / rows.length;
  const direction = opening ? "normal" : "reverse";
  const space = body.animate(
    heights.map((height) => ({ height: `${height}px`, overflow: "clip" })),
    { duration, direction, delay: opening ? 0 : FADE - ROW, fill: "both" },
  );
  const fades = rows.map((row, index) =>
    row.animate(
      { opacity: [0, 1] },
      {
        duration: FADE,
        direction,
        delay: opening ? index * step : (rows.length - 1 - index) * step,
        easing: EASING,
        fill: "both",
      },
    ),
  );

  const animations = [space, ...fades];
  const finish = () => {
    if (!running.delete(finish)) return;
    onFinish();
    for (const animation of animations) animation.cancel();
  };
  running.add(finish);
  Promise.all(animations.map((animation) => animation.finished)).then(finish, () => {});
}
