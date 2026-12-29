import { useLayoutEffect, useRef, type ReactNode } from "react";

export function MenuDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape and the close button dismiss the dialog.
    <dialog
      className="menu"
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}
    >
      <strong>{title}</strong>
      {children}
      <button type="button" className="dismiss" onClick={close}>
        [close]
      </button>
    </dialog>
  );
}
