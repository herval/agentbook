// agentbook's app on a phone, when it's what shows this page (design/mobile-app.md; the app is in agentbook-ios). A
// browser's passkeys and Google's sign-in don't work in an app's web view, so the app does both with a key of its own,
// a passkey of yours like any other. It also has what a page can't do: the icon's badge, its other hubs, its settings.
//
// The app puts `agentbookShell` on this page, and no other, before the page's code runs.
import type { ThemeId } from "../../plugin/shared/themes.ts";
import type { PasskeySignature } from "../../plugin/shared/types.ts";

// What this page asks the app for, and what each answers. A failure is an Error whose message says why, for a toast.
export interface ShellAsks {
  // The phone's key's signature on `what` (canonical JSON). `hours`: a key it signed once may sign instead, for that
  // long (signCommand in passkeys.ts). `keys`: the passkeys that may sign this.
  sign: { ask: { what: string; keys: string[]; hours: number }; answer: PasskeySignature };
  // Until when that key signs without Face ID, or null.
  session: { ask: object; answer: { expires: string } | null };
  // Face ID again from the next command on.
  forget: { ask: object; answer: object };
  // Sign in again with the phone's key: the page has its cookie once this answers.
  signin: { ask: object; answer: object };
  badge: { ask: { n: number }; answer: object };
  // A theme pinned here is the phone's bar's too.
  theme: { ask: { theme: "system" | "light" | "dark" }; answer: object };
  // The app's icon is the theme's (themes.ts). One with no icon in the app yet changes nothing.
  icon: { ask: { theme: ThemeId }; answer: object };
  // agentbook for Mac's tabs, each a page like this one: what's open after `act`, and what was closed, the last one
  // first. It says each change too, in an "agentbook-tabs" event on the window (MacTabs.tsx). `at`: an address after the
  // #. `i`: a place in the row, from 0. `behind`: this tab stays in front. An app whose tabs have no `at` knows only
  // list, new with nothing else, pick and close.
  tabs: {
    ask: { act: "list" } | { act: "new"; at?: string; i?: number; behind?: boolean } | { act: "pick" | "close"; id: string } | { act: "move"; id: string; i: number } | { act: "reopen"; id?: string };
    answer: { tabs: MacTab[]; closed?: Omit<MacTab, "on">[] };
  };
  // The app's own screens.
  scanBrowser: { ask: object; answer: object };
  hubs: { ask: object; answer: object };
  notifications: { ask: object; answer: object };
}
export interface MacTab {
  id: string;
  title: string;
  at?: string;
  on: boolean;
}
export interface Shell {
  v: 1;
  platform: "ios" | "android" | "macos";
  scanBrowser?: boolean;
  // The phone's passkey, by its id.
  key: string;
  request<K extends keyof ShellAsks>(t: K, body: ShellAsks[K]["ask"]): Promise<ShellAsks[K]["answer"]>;
}
declare global {
  interface Window {
    agentbookShell?: Shell;
    // For agentbook for Mac: whether loading this page again would lose something (main.tsx).
    agentbookBusy?: () => boolean;
  }
}
// The app around this page, or null in a browser.
export const shell = (): Shell | null => (typeof window === "undefined" ? null : window.agentbookShell || null);
// What this page is open on, by name: the app's device, or a browser.
export const thisDevice = (): string => (!shell() ? "this browser" : shell().platform === "macos" ? "this Mac" : "this phone");
// This page at `hash`, from agentbook for Mac, in the browser, where your passkeys sign: the app keeps only the page's
// "/" to its own window (isPage in mac/App/Sources/PageTab.swift).
export const inBrowser = (hash: string): void => void window.open(`${location.origin}/index.html${hash}`);
// What the app calls its list of hubs (the `hubs` ask): on a Mac, the Server menu.
export const hubsName = (): string => (shell()?.platform === "macos" ? "Server" : "Hubs");
// Ask it, where nobody waits for the answer.
export function tellShell<K extends keyof ShellAsks>(t: K, body: ShellAsks[K]["ask"]): void {
  void shell()
    ?.request(t, body)
    .catch(() => {});
}
