// System / Light / Dark, at the foot of the left column and the menu (LeftNav): one pick, applied at once and kept
// in this browser (lib/theme.ts). System is the default and follows the OS live.
import { usePref } from "../lib/hooks.ts";
import { applyTheme, THEME_PREF } from "../lib/theme.ts";
import type { Theme } from "../lib/theme.ts";

const CHOICES: [Theme, string][] = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

export function ThemePick() {
  const [theme, setTheme] = usePref<Theme>(THEME_PREF, "system");
  const pick = (v: Theme) => {
    setTheme(v);
    applyTheme(v);
  };
  return (
    <div className="theme-pick" role="group" aria-label="Theme">
      <span>Theme</span>
      <div className="theme-pick-seg">
        {CHOICES.map(([v, label]) => (
          <button key={v} type="button" className={theme === v ? "is-on" : undefined} aria-pressed={theme === v} title={v === "system" ? "Follow the system" : `Always ${v}`} onClick={() => pick(v)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
