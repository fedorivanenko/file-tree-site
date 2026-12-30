import type { ComponentProps } from "react";

type Props = { /** Stands between brackets. */ label: string; isDanger?: boolean } & Omit<ComponentProps<"button">, "children">;

/** A button in words, like [save]. */
export const TextButton = ({ label, isDanger, type = "button", ...rest }: Props) => (
  <button type={type} data-danger={isDanger || undefined} {...rest}>
    {`[${label}]`}
  </button>
);
