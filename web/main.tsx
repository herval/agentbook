// agentbook's page: React draws it into #root from the store (lib/store.ts), which the server's answers and the page's
// stream fill. The address after the # says which screen (lib/route.ts).
// First: store.ts and route.ts import each other, and the store reads the address as it loads, with what route.ts keeps.
// Loaded from route.ts's side, that isn't there yet, and the feed's address throws.
import "./lib/store.ts";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { picking } from "./lib/api.ts";
import { initKeyboardGone } from "./lib/keyboard-gone.ts";
import { initLinks } from "./lib/links.ts";
import { followHash, openedAt } from "./lib/route.ts";
import { initScroll } from "./lib/scroll.ts";
import { boot } from "./lib/session.ts";
import { alsoWriting, reloadIfStale, writing } from "./lib/chrome.ts";
import { editing, usePageUi } from "./components/pages/state.ts";
import { anyStaged } from "./components/thread/staged.tsx";
import { shell } from "./lib/shell.ts";
import { initInstall } from "./lib/install-store.ts";
import { applyTheme, readTheme } from "./lib/theme.ts";
// @mentions in any text become chips, wherever Markdown draws it (it registers them).
import "./lib/mentions.tsx";
import "./themes/editions.css";
import "./themes/surfaces.css";
import "./themes/thread.css";

initInstall();

// index.html sets this before the first paint; doing it again here keeps the page right if it is ever served without
// that script.
applyTheme(readTheme());

// An iPhone zooms the page in when you tap a box whose text is under 16px (the composer's is 15px) and stays zoomed
// after you send, so the page runs off the right edge (the React port dropped this once, and phones broke again).
// maximum-scale=1 stops that zoom,
// and keeps a page a little too wide at scale 1 instead of shrinking it to fit. iOS lets you pinch-zoom whatever it
// says, Android wouldn't, so only there.
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
  document.querySelector('meta[name="viewport"]')?.setAttribute("content", `width=device-width, initial-scale=1, maximum-scale=1${shell() ? ", viewport-fit=cover" : ""}`);
  initKeyboardGone();
}

// Each screen keeps its own place in the window (lib/scroll.ts).
initScroll();
// A thread's address opens it in the app's mode.
openedAt();
// A share link clicked anywhere opens on this page (lib/links.ts).
initLinks();
window.addEventListener("hashchange", () => {
  if (reloadIfStale()) return;
  followHash();
});
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && reloadIfStale());
// What's changed by hand on a page and not saved yet goes with this one, so closing it asks first. Only while there is some:
// from a page that always listens for this, Chrome can fail to get to the next one.
alsoWriting(editing);
// Files on a box that haven't gone are in this page alone, and so is a picker that's open.
alsoWriting(() => picking() || anyStaged());
const askFirst = (e: Event) => e.preventDefault();
usePageUi.subscribe(() => (editing() ? window.addEventListener : window.removeEventListener)("beforeunload", askFirst));
// agentbook for Mac asks before it loads this page at another of its addresses (move in mac/App/Sources/Model.swift), and
// the iPhone app before it goes on at another hub (Standby.swift in agentbook-ios). A dialog counts too, but not Add
// phone's code, which opens again with the page, until a phone waits there for your yes.
if (shell()?.platform === "macos" || shell()?.platform === "ios") window.agentbookBusy = () => writing() || !!document.querySelector("dialog[open]:not(.modal--phone), [data-phone-ask]");
createRoot(document.getElementById("root")).render(<App />);
boot();
