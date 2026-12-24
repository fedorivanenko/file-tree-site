import { icons } from "./icons.ts";

export type IconName = keyof typeof icons;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" width="20" height="20" viewBox="0 -960 960 960" aria-hidden="true">
    <path d={icons[name]} />
  </svg>
);
