// Light or dark. Until someone chooses, the page follows their system.
import { useEffect } from "react";
import { Icon } from "./icon.tsx";

const KEY = "theme";
const THEMES = ["light", "dark"] as const;

/** Runs before the page is painted, or it would show in the other colors for a moment. */
export const applyTheme = `try{const t=localStorage.getItem("${KEY}");if(${JSON.stringify(THEMES)}.includes(t))document.documentElement.dataset.theme=t}catch{}`;

function choose(theme: string) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Then it lasts until the page is closed.
  }
}

/** Which one is on is up to the stylesheet, because the server can't know it. */
export const ThemeSwitch = () => (
  // biome-ignore lint/a11y/useSemanticElements: two standalone theme buttons outside of a form
  <div className="theme" role="group" aria-label="Colors">
    {THEMES.map((theme) => (
      <button key={theme} type="button" data-theme-name={theme} aria-label={theme} title={theme} onClick={() => choose(theme)}>
        <Icon name={theme} />
      </button>
    ))}
  </div>
);

/** In place of the switch: nobody could take back what they chose with it before. */
export function NoThemeSwitch() {
  useEffect(() => {
    delete document.documentElement.dataset.theme;
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Then nothing was kept either.
    }
  }, []);
  return null;
}
