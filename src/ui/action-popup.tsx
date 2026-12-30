import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

type Props = {
  label: string;
  /** The button that opened it. It opens above that, or below without room. */
  opener: RefObject<HTMLElement | null>;
  close: () => void;
  children: ReactNode;
};

const GAP = 4;

/** Actions beside the button that opens them, in one line. Escape and a click elsewhere close it. */
export function ActionPopup({ label, opener, close, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it opens
  useLayoutEffect(() => {
    const popup = ref.current!;
    popup.showPopover();
    popup.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
    const onToggle = (event: Event) => (event as ToggleEvent).newState === "closed" && close();
    popup.addEventListener("toggle", onToggle);
    return () => {
      popup.removeEventListener("toggle", onToggle);
      popup.hidePopover();
    };
  }, []);
  // Every time, because what it asks can be wider than the actions.
  useLayoutEffect(() => {
    const popup = ref.current!;
    const around = opener.current!.getBoundingClientRect();
    popup.style.left = "0";
    const isAbove = around.top > popup.offsetHeight + GAP;
    popup.toggleAttribute("data-above", isAbove);
    // From the start of the page, so that it scrolls with its row.
    popup.style.top = `${scrollY + (isAbove ? around.top - GAP : around.bottom + GAP)}px`;
    const right = Math.min(around.right, document.documentElement.clientWidth - GAP);
    popup.style.left = `${Math.max(GAP, right - popup.offsetWidth)}px`;
  });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms
    <div ref={ref} popover="auto" className="popup" role="group" aria-label={label}>
      {children}
    </div>
  );
}
