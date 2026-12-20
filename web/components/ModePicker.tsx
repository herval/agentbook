// The app's mode, at the head of the left column: one row that says Mode and the one you're in, and opens the seven,
// in a menu or, in a phone's menu, in place. Where a mode has a column of its own the row heads that: the Workbench's
// rail, the chat's list. The board has none, nor does an agent's page, and the row starts their bar. Any other screen
// has the row in its menu, behind ☰. What picking one does is bar/mode.ts's.
import { useCallback, useEffect, useState } from "react";
import { MODE_KEY, modeOf, MODES } from "../lib/app-mode.ts";
import { MENU, setChrome, useChrome, useMedia } from "../lib/chrome.ts";
import { useDismiss, usePref } from "../lib/hooks.ts";
import { useUnreadCounts } from "../lib/read.ts";
import { pickMode } from "./bar/mode.ts";
import { Icon } from "./Icon.tsx";

// `menu`: the one in a menu, which doesn't count as the screen's.
export function ModePicker({ menu = false }: { menu?: boolean }) {
  useEffect(() => {
    if (menu) return;
    setChrome({ moded: useChrome.getState().moded + 1 });
    return () => setChrome({ moded: useChrome.getState().moded - 1 });
  }, [menu]);
  const [kept] = usePref(MODE_KEY, "cards");
  const [on, icon, label] = modeOf(kept);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  const { total } = useUnreadCounts();
  return (
    <div className="mp" ref={ref}>
      <button className="mp-now" type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="mp-what">Mode</span>
        <Icon name={icon} />
        <b>{label}</b>
        <Icon name="down" className="mp-down" />
      </button>
      {open && (
        <div className="mp-list" role="menu" aria-label="Mode">
          {MODES.map(([k, i, l]) => (
            <button
              key={k}
              type="button"
              role="menuitemradio"
              aria-checked={on === k}
              data-mode={k}
              onClick={() => {
                close();
                pickMode(k);
              }}
            >
              <Icon name={i} />
              {l}
              {k === "inbox" && total > 0 && <span className="n">{total}</span>}
              {on === k && <Icon name="check" className="mp-ok" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// The menu drawer's: not while the screen under it has the row.
export const DrawerMode = () => (useChrome((c) => c.moded) ? null : <ModePicker menu />);
// A group's and a workspace's left column has it, where the Feed's would: below that width the menu does.
export const SideMode = () => (useMedia(MENU) ? null : <ModePicker />);
