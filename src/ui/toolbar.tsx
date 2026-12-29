import { template } from "./template.ts";
import { canManage } from "../auth/roles.ts";
import type { SiteData } from "../server/api.ts";
import { logOut } from "./login.ts";

type Props = {
  viewer: NonNullable<SiteData["viewer"]>;
  isPreview: boolean;
  busy: boolean;
  problem: string | null;
  onSwitch: () => void;
};

/**
 * Floats over the page and is not part of it, so a preview is the page that
 * visitors get. It is the same in both modes, so that nothing in it moves.
 */
export function Toolbar({ viewer, isPreview, busy, problem, onSwitch }: Props) {
  const mode = (label: string, isOn: boolean) => (
    <button
      type="button"
      aria-pressed={isOn}
      disabled={busy}
      onClick={isOn ? undefined : onSwitch}
      title={`Cmd+${template.keys.edit.toUpperCase()} or Ctrl+${template.keys.edit.toUpperCase()}`}
    >
      {label}
    </button>
  );
  return (
    <aside className="toolbar" data-tool="" aria-label="Site tools">
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms */}
        <span className="switch" role="group" aria-label="Mode">
          {mode("edit", !isPreview)}
          {mode("preview", isPreview)}
        </span>
        <span className="person">
          {viewer.name} ({viewer.role})
        </span>
        <a href="/admin" title={canManage(viewer.role) ? "People, apps and trash" : "Apps and trash"}>
          [{canManage(viewer.role) ? "admin" : "trash"}]
        </a>
        <button type="button" onClick={logOut}>
          [log out]
        </button>
      </div>
    </aside>
  );
}
