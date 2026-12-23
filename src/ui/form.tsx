import type { InputHTMLAttributes } from "react";

export const Field = ({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) => (
  <label className="field">
    <span>{label}</span>
    <input required {...input} />
  </label>
);
