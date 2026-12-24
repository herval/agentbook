// The app's mode, as the title of every list of threads: one row that names the one you're in, unframed, and opens the
// seven, in a menu or, at the foot of a phone's menu, in place above the row. It's first in the list's bar
// (ScopeBar.tsx), at the bar's left; the Workbench's and the Chat's list is a column, and it heads that. A screen with
// no list of threads (a thread's page, a machine's) has the row in its menu, behind ☰. What picking one does is
// bar/mode.ts's.
import { useCallback, useEffect, useState } from "react";
import { MODE_KEY, modeOf, MODES } from "../lib/app-mode.ts";
import { setChrome, useChrome } from "../lib/chrome.ts";
import { useDismiss, usePref } from "../lib/hooks.ts";
import { useUnreadCounts } from "../lib/read.ts";
import { pickMode } from "./bar/mode.ts";
import { feedViewOf } from "./bar/scope.ts";
import type { ScopeName } from "./bar/scope.ts";
import { Icon } from "./Icon.tsx";

// `menu`: the one in a menu, which doesn't count as the screen's. `name`: whose list it's the title of. People's shows
// as three of the seven, and says the one it shows as.
export function ModePicker({ menu = false, name = "feed" }: { menu?: boolean; name?: ScopeName }) {
  useEffect(() => {
    if (menu) return;
    setChrome({ moded: useChrome.getState().moded + 1 });
    return () => setChrome({ moded: useChrome.getState().moded - 1 });
  }, [menu]);
  const [kept] = usePref(MODE_KEY, "cards");
  const [on, icon, label] = modeOf(feedViewOf(kept, name));
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  const { total } = useUnreadCounts();
  return (
    <div className="mp" ref={ref}>
      <button className="mp-now" type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Mode: ${label}`} title="Mode" onClick={() => setOpen(!open)}>
        <Icon name={icon} />
        <b>{label}</b>
        <Icon name="down" className="mp-down" />
      </button>
      {open && (
        <div className="mp-list" role="menu" aria-label="Mode">
          {MODES.filter(([k]) => feedViewOf(k, name) === k).map(([k, i, l]) => (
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

// The menu's: not while the screen under it has the row.
export const DrawerMode = () => (useChrome((c) => c.moded) ? null : <ModePicker menu />);
