import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { setChrome, useChrome } from "../lib/chrome.ts";
import { THEMES, type ThemeId } from "../../plugin/shared/themes.ts";
import { post } from "../lib/api.ts";
import { usePref } from "../lib/hooks.ts";
import { getApp, setApp, useApp } from "../lib/store.ts";
import { toast } from "../lib/toast.ts";
import { applyTheme, currentTheme, THEME_PREF } from "../lib/theme.ts";
import type { Theme } from "../lib/theme.ts";
import { findEdition } from "../themes/catalog.ts";
import type { Edition } from "../themes/catalog.ts";
import { Dialog } from "./Dialog.tsx";
import { Icon } from "./Icon.tsx";
import { SetCard, SetRow, SetRows } from "./people/SetRows.tsx";
import "../themes/picker.css";

const MODES: [Theme, string][] = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

function Logo({ edition }: { edition?: Edition }) {
  if (!edition) {
    return (
      <span className="edition-logo" aria-hidden="true">
        <img src="./icons/scamper-192.png" alt="" />
        <b>agentbook</b>
      </span>
    );
  }
  const mask = `url("./themes/type/${edition.word}.svg")`;
  return (
    <span className="edition-logo" aria-hidden="true" style={{ backgroundColor: edition.colors.top, color: edition.foreground }}>
      <img src={`./themes/art/${edition.id}.svg`} alt="" />
      <span style={{ maskImage: mask, WebkitMaskImage: mask }} />
    </span>
  );
}

// Saving a theme to your account. Every page of yours changes once the server has it.
export function useThemeChoice() {
  const current = useApp(currentTheme);
  const [saving, setSaving] = useState(false);
  // -> why it wasn't saved, or null once it is.
  const choose = async (theme: ThemeId): Promise<string | null> => {
    if (theme === current) return null;
    const user = getApp().me?.id;
    setSaving(true);
    try {
      const r = await post<{ prefs: { theme: ThemeId } }>("/api/me/prefs", { theme }, { quiet: true });
      if (getApp().me?.id !== user) return null;
      if (!r.ok || r.data.prefs?.theme !== theme) return r.data.error || "Couldn't save the theme.";
      // A later change from another session can arrive before our response.
      setApp((s) => currentTheme(s) === current
        ? { auth: { ...s.auth, prefs: { ...s.auth.prefs, theme } } }
        : s);
      return null;
    } catch {
      return "Couldn't save the theme: agentbook didn't answer.";
    } finally {
      setSaving(false);
    }
  };
  return { current, saving, choose };
}

// Each theme as its logo and its name: in the Themes dialog, and in the setup wizard's first step.
export function ThemeButtons({ current, off, pick }: { current: ThemeId; off: boolean; pick: (id: ThemeId) => void }) {
  return THEMES.map((id) => {
    const edition = findEdition(id);
    return (
      <button key={id} type="button" value={id} aria-pressed={current === id} disabled={off} onClick={() => pick(id)}>
        <Logo edition={edition} />
        <span className="edition-name">
          {edition?.name || "Original"}
          {current === id && <Icon name="check" />}
        </span>
      </button>
    );
  });
}
// Light, dark, or as the system is, in this browser: seen at once.
export function ColorMode() {
  const [mode, saveMode] = usePref<Theme>(THEME_PREF, "system");
  const pick = (value: Theme) => {
    saveMode(value);
    applyTheme(value);
  };
  return (
    <div className="theme-pick" role="group" aria-label="Color mode">
      {MODES.map(([value, label]) => (
        <button key={value} type="button" value={value} className={mode === value ? "is-on" : undefined} aria-pressed={mode === value} onClick={() => pick(value)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ThemeBox() {
  const { current, saving, choose } = useThemeChoice();
  const pick = async (id: ThemeId) => {
    const failed = await choose(id);
    if (failed) toast(failed);
  };
  return (
    <SetCard id="appearance" title="Appearance">
      <SetRows>
        <SetRow
          name="Theme"
          wide
          end={
            <div className="theme-tiles" role="group" aria-label="Theme" aria-busy={saving}>
              {THEMES.map((id) => {
                const edition = findEdition(id);
                const name = edition?.name || "Original";
                return (
                  <button key={id} type="button" value={id} title={name} aria-label={name} aria-pressed={current === id} disabled={saving} style={edition ? { backgroundColor: edition.colors.top } : undefined} onClick={() => void pick(id)}>
                    <img src={edition ? `./themes/art/${id}.svg` : "./icons/scamper-192.png"} alt="" />
                  </button>
                );
              })}
            </div>
          }
        />
        <SetRow name="Color mode" end={<ColorMode />} />
      </SetRows>
    </SetCard>
  );
}

// Leave selection to Enter or Space so browsing never changes the page underneath.
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const grid = event.currentTarget;
  const item = event.target;
  if (!(item instanceof HTMLButtonElement) || event.altKey || event.ctrlKey || event.metaKey) return;
  const items = Array.from(grid.querySelectorAll("button"));
  const index = items.indexOf(item);
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  const last = items.length - 1;
  const lastRow = last - last % columns;
  const targets = {
    ArrowRight: index + 1, ArrowLeft: index - 1,
    // The last row can be short. On a phone its single tile spans both columns.
    ArrowDown: index < lastRow ? Math.min(index + columns, last) : index, ArrowUp: index - columns,
    Home: 0, End: last,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  items[targets[event.key]]?.focus();
}

function Gallery({ close }: { close: () => void }) {
  const { current, saving, choose } = useThemeChoice();
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const pick = async (id: ThemeId) => {
    setError("");
    const failed = await choose(id);
    if (failed) setError(failed);
    else close();
  };

  return (
    <>
      <header className="viewer-h">
        <b className="viewer-t">Themes</b>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={close}>
          <Icon name="x" />
        </button>
      </header>
      <div ref={list} className="edition-grid" onKeyDown={moveFocus} aria-busy={saving}>
        <ThemeButtons current={current} off={saving} pick={(id) => void pick(id)} />
      </div>
      {error && <p className="edition-error" role="alert">{error}</p>}
    </>
  );
}

// Themes, from search, without navigating away from a draft. Settings has them in its Appearance card.
export function ThemeDialog() {
  const open = useChrome((c) => c.themesOpen);
  const close = () => setChrome({ themesOpen: false });
  return (
    <Dialog open={open} onClose={close} label="Themes" className="viewer edition-dialog">
      <Gallery close={close} />
    </Dialog>
  );
}
