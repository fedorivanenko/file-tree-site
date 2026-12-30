import { useLayoutEffect, useRef, type ReactNode } from "react";
import { labels as copyLabels } from "./labels.ts";
import { TextButton } from "./text-button.tsx";

type Props = {
  title: string;
  /** Takes it off the page. `isEscape` tells the key from a click. */
  close: (isEscape: boolean) => void;
  /** For what needs more room than a menu: lists and texts, or pictures. */
  size?: "wide" | "large";
  /** Whether the server can send it with the page. Then it is there before the scripts are. */
  isServed?: boolean;
  children: ReactNode;
};

/** Everything that opens over the page, in its center. */
export function Dialog({ title, close, size, isServed, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when it opens
  useLayoutEffect(() => {
    const dialog = ref.current!;
    // Only scripts can put it above the page, where the keyboard can't leave it.
    dialog.removeAttribute("open");
    dialog.showModal();
    // A menu starts at its first action, and not at the button that closes it. What is there to read starts at the top.
    const first = [...dialog.querySelectorAll<HTMLElement>("button:enabled, input, textarea, select")].find((control) => !control.closest("header"));
    if (first && !size) return first.focus();
    dialog.focus();
    dialog.scrollTop = 0;
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="dialog"
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      data-size={size}
      open={isServed}
      // What is around it on the page also listens for Escape.
      onKeyDown={(event) => event.key === "Escape" && event.stopPropagation()}
      onCancel={(event) => {
        // Choosing a file can be cancelled too.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close(true);
      }}
      // Some browsers close it without asking first.
      onClose={(event) => event.target === event.currentTarget && !ref.current?.open && close(true)}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close(false);
      }}
    >
      <header>
        <strong>{title}</strong>
        <TextButton label="x" aria-label={copyLabels.close} title={copyLabels.close} onClick={() => close(false)} />
      </header>
      {children}
    </dialog>
  );
}
