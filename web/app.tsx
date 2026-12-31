// The page: the top bar, the screen the address names (views/index.ts), the menu drawer, and what floats over them
// (the toast, ⌘K). Signed out, the sign-in page instead; and while Claude or ChatGPT signs in, only that (ConnectApp.tsx).
import { useEffect, useLayoutEffect } from "react";
import { FileViewer } from "./components/FileViewer.tsx";
import { CommentBox, CommentOver, LitWords } from "./components/thread/WordComments.tsx";
import { FullHead } from "./components/Full.tsx";
import { ThemeDialog } from "./components/ThemePick.tsx";
import { FindBar } from "./components/FindBar.tsx";
import { Goto } from "./components/Goto.tsx";
import { HoldKeys } from "./components/HoldKeys.tsx";
import { Icon, IconSprite } from "./components/Icon.tsx";
import { InstallBanner, InstallDialog } from "./components/InstallApp.tsx";
import { PasskeyAsk } from "./components/people/PasskeyAsk.tsx";
import { LeftNav } from "./components/LeftNav.tsx";
import { Loading } from "./components/Loading.tsx";
import { DrawerMode } from "./components/ModePicker.tsx";
import { NeedsSheet } from "./components/NeedsSheet.tsx";
import { PhoneMenu } from "./components/PhoneMenu.tsx";
import { Toaster } from "./components/Toaster.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { AddAgentDialog } from "./components/agents/AddAgentDialog.tsx";
import { UpdateBanner } from "./components/machines/UpdateBanner.tsx";
import { isOnboarding } from "./components/welcome/WelcomeCard.tsx";
import { Wizard } from "./components/welcome/Wizard.tsx";
import { AddWsDialog } from "./components/workspaces/AddWs.tsx";
import { closeDrawer, NARROW, setChrome, useChrome, useMedia } from "./lib/chrome.ts";
import { useFull } from "./lib/full.ts";
import { useUnreadCounts } from "./lib/read.ts";
import { viewKey } from "./lib/route.ts";
import { applyEdition, currentEdition, currentTheme } from "./lib/theme.ts";
import { tellShell } from "./lib/shell.ts";
import { useApp } from "./lib/store.ts";
import { AddMac, addMacHash } from "./views/auth/AddMac.tsx";
import { ConnectApp } from "./views/auth/ConnectApp.tsx";
import { SignIn } from "./views/auth/SignIn.tsx";
import { VIEWS } from "./views/index.ts";

export function App() {
  const booted = useApp((s) => s.booted);
  const me = useApp((s) => s.me);
  const edition = useApp(currentEdition);
  useLayoutEffect(() => applyEdition(edition), [edition]);
  const hasData = useApp((s) => !!s.data);
  const route = useApp((s) => s.route);
  // The page an app on a computer signs in with, where only adding that computer shows (AddMac.tsx).
  const mac = addMacHash();
  return (
    <>
      <IconSprite />
      {!booted ? null : !me ? <SignIn /> : mac ? <AddMac app={mac} /> : route?.name === "connectapp" ? <ConnectApp /> : !hasData ? <Loading /> : <SignedIn />}
      <Toaster />
    </>
  );
}

function SignedIn() {
  const route = useApp((s) => s.route);
  const machines = useApp((s) => s.data?.machines);
  const onboarding = isOnboarding(machines);
  const { drawer, sided, searching } = useChrome();
  const View = VIEWS[route.name] || VIEWS.feed;
  const full = useFull(route);
  const narrow = useMedia(NARROW);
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
    setChrome({ needsOpen: false });
  }, [route, onboarding]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && useChrome.getState().drawer && !(e.target as HTMLElement)?.closest?.("form") && closeDrawer();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);
  // In agentbook's app, the icon is your theme's, and its badge is what needs you.
  const theme = useApp(currentTheme);
  useEffect(() => tellShell("icon", { theme }), [theme]);
  const needs = useUnreadCounts().needs;
  useEffect(() => tellShell("badge", { n: needs }), [needs]);
  if (onboarding)
    return (
      <>
        <Wizard />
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
      {/* The menu: the left column, as a drawer below 1180px and on a screen that has no left column of its own. Below
          860px you head it (PhoneMenu.tsx). */}
      <aside className="drawer--left" data-menu aria-label="Menu" onClick={(e) => (e.target as HTMLElement).closest("a[href]") && closeDrawer()}>
        {narrow ? (
          <PhoneMenu />
        ) : (
          <>
            <div className="drawer-head">
              <button className="drawer-x" type="button" aria-label="Close the menu" title="Close" onClick={closeDrawer}>
                <Icon name="x" />
              </button>
              <a className="wordmark" href="#/">
                agentbook
              </a>
            </div>
            {!sided && (
              <>
                <DrawerMode />
                <LeftNav />
              </>
            )}
          </>
        )}
      </aside>
      <div className="drawer-bar">
        <button className="drawer-x" type="button" aria-label="Close" title="Close" onClick={closeDrawer}>
          <Icon name="x" />
        </button>
      </div>
      <div className="scrim" onClick={closeDrawer} />
      <NeedsSheet />
      <Goto />
      <FindBar />
      <HoldKeys />
      <FileViewer />
      <CommentOver />
      <CommentBox />
      <LitWords />
      <AddWsDialog />
      <AddAgentDialog />
      <InstallDialog />
      <ThemeDialog />
      <PasskeyAsk />
    </>
  );
}
