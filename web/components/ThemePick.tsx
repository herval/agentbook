import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { setChrome, useChrome } from "../lib/chrome.ts";
import { THEMES, type ThemeId } from "../../plugin/shared/themes.ts";
import { post } from "../lib/api.ts";
import { usePref } from "../lib/hooks.ts";
import { getApp, setApp, useApp } from "../lib/store.ts";
import { applyTheme, THEME_PREF } from "../lib/theme.ts";
import type { Theme } from "../lib/theme.ts";
import { findEdition } from "../themes/catalog.ts";
import type { Edition } from "../themes/catalog.ts";
import { Dialog } from "./Dialog.tsx";
import { Icon } from "./Icon.tsx";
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

export function ThemeBox() {
  const edition = useApp((s) => findEdition(s.auth.prefs?.theme));
  const [mode, saveMode] = usePref<Theme>(THEME_PREF, "system");
  const setMode = (value: Theme) => {
    saveMode(value);
    applyTheme(value);
  };
  return (
    <section className="card box set" id="set-appearance">
      <h3>Appearance</h3>
      <div className="set-row appearance-row">
        <button className="edition-open" type="button" aria-haspopup="dialog" onClick={() => setChrome({ themesOpen: true })}>
          <Logo edition={edition} />
          <span>Theme</span>
          <b>{edition?.name || "Original"}</b>
          <Icon name="next" />
        </button>
        <div className="theme-pick" role="group" aria-label="Color mode">
          {MODES.map(([value, label]) => (
            <button key={value} type="button" value={value} className={mode === value ? "is-on" : undefined} aria-pressed={mode === value} onClick={() => setMode(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </section>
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
  const targets = {
    ArrowRight: index + 1, ArrowLeft: index - 1,
    ArrowDown: index + columns, ArrowUp: index - columns,
    Home: 0, End: items.length - 1,
  };
  if (!Object.hasOwn(targets, event.key)) return;
  event.preventDefault();
  items[targets[event.key]]?.focus();
}

function Gallery({ close }: { close: () => void }) {
  const current = useApp((s) => s.auth.prefs?.theme ?? "original");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  async function choose(theme: ThemeId) {
    if (theme === current) return close();
    const user = getApp().me?.id;
    setSaving(true);
    setError("");
    try {
      const r = await post<{ prefs: { theme: ThemeId } }>("/api/me/prefs", { theme }, { quiet: true });
      if (getApp().me?.id !== user) return;
      if (!r.ok || r.data.prefs?.theme !== theme) {
        setError(r.data.error || "The server didn’t save the theme.");
        return;
      }
      // A later change from another session can arrive before our response.
      setApp((s) => (s.auth.prefs?.theme ?? "original") === current
        ? { auth: { ...s.auth, prefs: { ...s.auth.prefs, theme } } }
        : s);
      close();
    } catch {
      setError("Couldn’t reach agentbook. Choose a theme to retry.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <header className="viewer-h">
        <b className="viewer-t">Themes</b>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={close}>
          <Icon name="x" />
        </button>
      </header>
      <div ref={list} className="edition-grid" onKeyDown={moveFocus} aria-busy={saving}>
        {THEMES.map((id) => {
          const edition = findEdition(id);
          return (
            <button key={id} type="button" value={id} aria-pressed={current === id} disabled={saving} onClick={() => choose(id)}>
              <Logo edition={edition} />
              <span className="edition-name">{edition?.name || "Original"}{current === id && <Icon name="check" />}</span>
            </button>
          );
        })}
      </div>
      {error && <p className="edition-error" role="alert">{error}</p>}
    </>
  );
}

// Available from Settings and from search without navigating away from a draft.
export function ThemeDialog() {
  const open = useChrome((c) => c.themesOpen);
  const close = () => setChrome({ themesOpen: false });
  return (
    <Dialog open={open} onClose={close} label="Themes" className="viewer edition-dialog">
      <Gallery close={close} />
    </Dialog>
  );
}
