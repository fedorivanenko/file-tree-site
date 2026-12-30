import { type MouseEvent, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { Result } from "../server/api.ts";
import { useAction } from "./action.ts";
import { PopupBox } from "./popup-box.tsx";

type Props = {
  label: string;
  /** The button that opened it. It opens above that, or below without room. */
  opener: RefObject<HTMLElement | null>;
  close: () => void;
  /** One below the other, for a button that stays in its place while the page scrolls. */
  isMenu?: boolean;
  children: ReactNode;
};

const GAP = 4;

/** For the button that opens and closes one. */
export function useOpener(isOpen: boolean, open: () => void, close: () => void) {
  const ref = useRef<HTMLButtonElement>(null);
  /** A press on the button closes the popup before the click, which would open it again. */
  const wasOpen = useRef(false);
  return {
    ref,
    "aria-expanded": isOpen,
    onPointerDown: () => {
      wasOpen.current = isOpen;
    },
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (isOpen || (event.detail && wasOpen.current)) return close();
      // Safari doesn't on a click, and the focus comes back to where it was.
      event.currentTarget.focus({ preventScroll: true });
      open();
    },
  };
}

/** For actions on an entry: what is open, whether it asks first, and what happens to that when one is done. */
export function useActions<Other extends string>() {
  const { busy, problem, setProblem, run } = useAction();
  const [shown, setShown] = useState<"actions" | Other | null>(null);
  const [isAsking, setAsking] = useState(false);
  const close = () => {
    setShown(null);
    setAsking(false);
    setProblem(null);
  };
  const opener = useOpener(shown !== null, () => setShown("actions"), close);
  /** Closes if it worked, or the problem would not be seen. */
  const act = (command: () => Promise<Result<unknown>>) => async () => {
    if (await run(command)) close();
  };
  return { busy, problem, setProblem, shown, setShown, isAsking, setAsking, close, opener, act };
}

/** Actions beside the button that opens them. Escape and a click elsewhere close it. */
export function ActionPopup({ label, opener, close, isMenu, children }: Props) {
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
    // From the start of the page, so that it scrolls with its row. A menu stays, like its button.
    popup.style.top = `${(isMenu ? 0 : scrollY) + (isAbove ? around.top - GAP : around.bottom + GAP)}px`;
    const right = Math.min(around.right, document.documentElement.clientWidth - GAP);
    popup.style.left = `${Math.max(GAP, right - popup.offsetWidth)}px`;
  });
  return (
    <PopupBox ref={ref} popover="auto" label={label} data-menu={isMenu || undefined}>
      {children}
    </PopupBox>
  );
}
