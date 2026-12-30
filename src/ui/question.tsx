// Asks once more before something is gone.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActionPopup, useOpener } from "./action-popup.tsx";
import { PopupButton } from "./popup-box.tsx";
import { TextButton } from "./text-button.tsx";

type Props = { /** The answer that does it. */ label: string; children: ReactNode; disabled?: boolean; onYes: () => void; onNo: () => void };

/** What a popup shows while it asks. */
export function Question({ label, children, disabled, onYes, onNo }: Props) {
  const cancel = useRef<HTMLButtonElement>(null);
  // After the popup is there. What had the focus before may be gone.
  useEffect(() => cancel.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <span role="alert">{children}</span>
      <PopupButton label={label} isDanger disabled={disabled} onClick={onYes} />
      <PopupButton label="cancel" ref={cancel} onClick={onNo} />
    </>
  );
}

type ConfirmProps = {
  label: string;
  /** For people who can't see what the button is beside. */
  about?: string;
  question: string;
  /** If it is shorter than the label. */
  answer?: string;
  disabled?: boolean;
  onConfirm: () => unknown;
};

/** A button that asks beside itself. */
export function ConfirmButton({ label, about, question, answer = label, disabled, onConfirm }: ConfirmProps) {
  const [isAsking, setAsking] = useState(false);
  const close = () => setAsking(false);
  const opener = useOpener(isAsking, () => setAsking(true), close);
  return (
    <>
      <TextButton label={label} aria-label={about} disabled={disabled} {...opener} />
      {isAsking && (
        <ActionPopup label={question} opener={opener.ref} close={close}>
          <Question
            label={answer}
            onNo={close}
            onYes={() => {
              close();
              onConfirm();
            }}
          >
            {question}
          </Question>
        </ActionPopup>
      )}
    </>
  );
}
