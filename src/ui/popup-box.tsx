// What every popup is made of. popup.tsx puts one beside selected text, and action-popup.tsx beside a button.
import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./icon.tsx";

export const PopupBox = ({ label, isAbove, ...rest }: { label: string; isAbove?: boolean } & ComponentProps<"div">) => (
  // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms
  <div {...rest} className="popup" role="group" aria-label={label} data-above={isAbove || undefined} />
);

type ButtonProps = {
  /** What it does. Without an icon or something else to show, it is also what it says. */
  label: string;
  icon?: IconName;
  children?: ReactNode;
  /** For what can be on or off. */
  isOn?: boolean;
  isDanger?: boolean;
  /** Leaves the focus where it is, or nothing would be selected any more. */
  keepsFocus?: boolean;
} & Pick<ComponentProps<"button">, "title" | "disabled" | "autoFocus" | "onClick">;

export function PopupButton({ label, icon, children, isOn, isDanger, keepsFocus, title, ...rest }: ButtonProps) {
  const shown = icon ? <Icon name={icon} /> : children;
  return (
    <button
      type="button"
      {...rest}
      aria-label={shown ? label : undefined}
      title={title ?? (shown ? label : undefined)}
      aria-pressed={isOn}
      data-danger={isDanger || undefined}
      tabIndex={keepsFocus ? -1 : undefined}
      onMouseDown={keepsFocus ? (event) => event.preventDefault() : undefined}
    >
      {shown ?? label}
    </button>
  );
}
