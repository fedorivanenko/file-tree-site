// Opens and closes an entry with one soft edge that wipes over what is inside.
// What comes below moves along with it. More to show takes longer, within limits.

/** Milliseconds. */
const SHORTEST = 150;
const LONGEST = 350;
/** Closing takes this part of the time: people are done with what is inside. */
const CLOSING = 0.8;
/** The most height of the soft edge, in pixels. */
const EDGE = 80;
/** Starts quickly and lands softly. Closing plays backwards, so its curve is turned around to do the same. */
const OPEN_EASING = "cubic-bezier(0.2, 0, 0, 1)";
const CLOSE_EASING = "cubic-bezier(1, 0, 0.8, 1)";

const running = new Set<() => void>();

export const isMotionReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Jumps to the end of anything still moving. */
export function settle() {
  for (const finish of [...running]) finish();
}

/**
 * Plays inside an entry that is open now. `onFinish` always runs, once.
 * After `waited`, it goes on from the row that showed the loading dots.
 */
export function play(entry: HTMLDivElement, opening: boolean, waited: boolean, onFinish: () => void) {
  settle();
  const body = entry.querySelector<HTMLElement>(":scope > div");
  if (!body) return onFinish();
  const { top, height } = body.getBoundingClientRect();
  // Nobody sees what is below the window, so the edge doesn't travel there.
  const seen = Math.min(height, Math.max(0, innerHeight - top) + EDGE);
  if (!seen) return onFinish();
  const edge = Math.min(EDGE, seen);
  // The edge goes on until it has left, or the last lines would light up at once.
  const way = seen + edge;
  const start = waited ? Math.min(seen, Number.parseFloat(getComputedStyle(body).lineHeight)) : 0;
  const duration = Math.min(LONGEST, SHORTEST + seen / 4);
  const animation = body.animate(
    { height: [`${start}px`, `${seen}px`], maskPosition: [`0 ${start - way}px`, "0 0"] },
    {
      duration: opening ? duration : duration * CLOSING,
      direction: opening ? "normal" : "reverse",
      easing: opening ? OPEN_EASING : CLOSE_EASING,
      fill: "both",
    },
  );
  const still = body.animate(
    {
      overflow: ["clip", "clip"],
      maskImage: Array(2).fill(`linear-gradient(#000 calc(100% - ${edge}px), transparent)`),
      maskSize: Array(2).fill(`100% ${way}px`),
      maskRepeat: Array(2).fill("no-repeat"),
    },
    { duration: 1, fill: "both" },
  );

  const finish = () => {
    if (!running.delete(finish)) return;
    onFinish();
    animation.cancel();
    still.cancel();
  };
  running.add(finish);
  animation.finished.then(finish, () => {});
}
