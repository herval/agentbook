// System / Light / Dark, as Settings' Appearance card (people/Settings.tsx): one pick, applied at once and kept in
// this browser (lib/theme.ts). System is the default and follows the OS live.
import { usePref } from "../lib/hooks.ts";
import { applyTheme, THEME_PREF } from "../lib/theme.ts";
import type { Theme } from "../lib/theme.ts";

const CHOICES: [Theme, string][] = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

export function ThemeBox() {
  const [theme, setTheme] = usePref<Theme>(THEME_PREF, "system");
  const pick = (v: Theme) => {
    setTheme(v);
    applyTheme(v);
  };
  return (
    <section className="card box set" id="set-appearance">
      <h3>Appearance</h3>
      <div className="set-row">
        <p>System follows your device's light or dark setting as it changes. The pick is kept in this browser.</p>
        <div className="theme-pick" role="group" aria-label="Theme">
          {CHOICES.map(([v, label]) => (
            <button key={v} type="button" className={theme === v ? "is-on" : undefined} aria-pressed={theme === v} title={v === "system" ? "Follow the system" : `Always ${v}`} onClick={() => pick(v)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
