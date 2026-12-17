// The page: the top bar, the screen the address names (views/index.ts), the menu drawer, and what floats over them
// (the toast, ⌘K). Signed out, the sign-in page instead.
import { useEffect, useLayoutEffect } from "react";
import { FileViewer } from "./components/FileViewer.tsx";
import { FullHead } from "./components/Full.tsx";
import { ThemeDialog } from "./components/ThemePick.tsx";
import { Goto } from "./components/Goto.tsx";
import { Icon, IconSprite } from "./components/Icon.tsx";
import { InstallBanner, InstallDialog } from "./components/InstallApp.tsx";
import { PasskeyAsk } from "./components/people/PasskeyAsk.tsx";
import { LeftNav } from "./components/LeftNav.tsx";
import { Toaster } from "./components/Toaster.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { AddAgentDialog } from "./components/agents/AddAgentDialog.tsx";
import { UpdateBanner } from "./components/machines/UpdateBanner.tsx";
import { Onboarding, isOnboarding } from "./components/welcome/WelcomeCard.tsx";
import { AddWsDialog } from "./components/workspaces/AddWs.tsx";
import { closeDrawer, useChrome } from "./lib/chrome.ts";
import { useFull } from "./lib/full.ts";
import { useUnreadCounts } from "./lib/read.ts";
import { viewKey } from "./lib/route.ts";
import { applyEdition } from "./lib/theme.ts";
import { findEdition } from "./themes/catalog.ts";
import { tellShell } from "./lib/shell.ts";
import { useApp } from "./lib/store.ts";
import { SignIn } from "./views/auth/SignIn.tsx";
import { VIEWS } from "./views/index.ts";

export function App() {
  const booted = useApp((s) => s.booted);
  const me = useApp((s) => s.me);
  const edition = useApp((s) => s.me ? findEdition(s.auth.prefs?.theme) : undefined);
  useLayoutEffect(() => applyEdition(edition), [edition]);
  const hasData = useApp((s) => !!s.data);
  return (
    <>
      <IconSprite />
      {!booted ? null : !me ? <SignIn /> : !hasData ? <Loading /> : <SignedIn />}
      <Toaster />
    </>
  );
}

function Loading() {
  return (
    <div className="shell-msg">
      <p className="muted">Loading…</p>
    </div>
  );
}

function SignedIn() {
  const route = useApp((s) => s.route);
  const machines = useApp((s) => s.data?.machines);
  const onboarding = isOnboarding(machines);
  const { drawer, sided, searching } = useChrome();
  const View = VIEWS[route.name] || VIEWS.feed;
  const full = useFull(route);
  // The drawers and the search box are classes on <body>, as agentbook.css has them.
  useEffect(() => {
    const b = document.body.classList;
    b.toggle("menu-drawer", !onboarding && !sided);
    b.toggle("drawer-left", !onboarding && drawer === "left");
    b.toggle("drawer-right", !onboarding && drawer === "right");
    b.toggle("searching", !onboarding && searching);
  }, [onboarding, drawer, sided, searching]);
  // Another screen: the drawers close (and it starts at its top, or where it was on Back: lib/scroll.ts).
  useEffect(() => {
    closeDrawer();
  }, [route, onboarding]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && useChrome.getState().drawer && !(e.target as HTMLElement)?.closest?.("form") && closeDrawer();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);
  // In agentbook's app, the icon's badge is what needs you.
  const needs = useUnreadCounts().needs;
  useEffect(() => tellShell("badge", { n: needs }), [needs]);
  if (onboarding)
    return (
      <>
        <Onboarding />
        <PasskeyAsk />
      </>
    );
  return (
    <>
      <TopBar />
      <UpdateBanner />
      <InstallBanner />
      {full ? <FullHead r={route} /> : null}
      <div data-view>
        <View key={viewKey(route)} />
      </div>
      {/* The menu: the left column, as a drawer below 1180px and on a screen that has no left column of its own. */}
      <aside className="drawer--left" data-menu aria-label="Menu" onClick={(e) => (e.target as HTMLElement).closest("a[href]") && closeDrawer()}>
        <div className="drawer-head">
          <button className="drawer-x" type="button" aria-label="Close the menu" title="Close" onClick={closeDrawer}>
            <Icon name="x" />
          </button>
          <a className="wordmark" href="#/">
            agentbook
          </a>
        </div>
        {!sided && <LeftNav />}
      </aside>
      <div className="drawer-bar">
        <button className="drawer-x" type="button" aria-label="Close" title="Close" onClick={closeDrawer}>
          <Icon name="x" />
        </button>
      </div>
      <div className="scrim" onClick={closeDrawer} />
      <Goto />
      <FileViewer />
      <AddWsDialog />
      <AddAgentDialog />
      <InstallDialog />
      <ThemeDialog />
      <PasskeyAsk />
    </>
  );
}
