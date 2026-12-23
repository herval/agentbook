// A phone's menu, the drawer your picture in the top bar opens: you, how many of your threads run and need you, the
// sidebar's rows (LeftNav), and at the drawer's foot the app's mode, on a screen with no list of threads to say it.
import { closeDrawer } from "../lib/chrome.ts";
import { NO_SCOPE, personHref, scopeHref } from "../lib/route.ts";
import { useApp } from "../lib/store.ts";
import { PersonAvatar } from "./Avatar.tsx";
import { useBellLists } from "./bar/bell.ts";
import { Icon } from "./Icon.tsx";
import { LeftNav } from "./LeftNav.tsx";
import { DrawerMode } from "./ModePicker.tsx";
import { needYou, openNeeds } from "./NeedsSheet.tsx";

export function PhoneMenu() {
  const me = useApp((s) => s.me);
  const running = useApp((s) => (s.data?.agents || []).reduce((n, a) => n + (a.mine === false ? 0 : a.working || 0), 0));
  const { needs } = useBellLists();
  if (!me) return null;
  return (
    <>
      {/* Where a screen reader starts, and its way out: everyone else taps beside the menu. */}
      <button className="drawer-x drawer-x--sr" type="button" onClick={closeDrawer}>
        Close the menu
      </button>
      <div className="pm-head">
        <a className="pm-me" href={personHref(me.username)}>
          <PersonAvatar who={me} size="av--pm" self />
          <b>{me.display_name}</b>
          <small>@{me.username}</small>
        </a>
        <a className="icon-btn pm-set" href={personHref(me.username, "settings")} aria-label="Settings" title="Settings">
          <Icon name="gear" />
        </a>
      </div>
      <div className="pm-counts">
        <a href={scopeHref("feed", NO_SCOPE, "working")}>
          <b>{running}</b> running
        </a>
        {needs ? (
          <button type="button" aria-haspopup="dialog" onClick={openNeeds}>
            <b>{needs}</b> {needYou(needs)}
          </button>
        ) : null}
      </div>
      <LeftNav phone />
      <DrawerMode />
    </>
  );
}
