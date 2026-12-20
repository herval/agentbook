// Before someone else's code runs here (an app, a page's widget, a doc's figure, an HTML file on a thread): whether this browser can keep it from
// sending out what you type in it. Chrome does since 152, by the header each is served with (server/frame-out.ts).
// Safari, Firefox and an older Chrome don't, so there it's asked about once, and what you open stays open: in this
// browser, for you, by what it's on (an app, or a page or doc with all of its own).
import { holdsCode } from "../../plugin/shared/holds-code.ts";
import { postOwner } from "./agents.ts";
import { setPref, usePref } from "./hooks.ts";
import { getApp, threadRow } from "./store.ts";

const PREF = "openedTheirs";
const MOST = 300;
const whose = (key: string) => `${getApp().me?.username || ""}|${key}`;
const openedNow = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(`agentbook.${PREF}`) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const asks = () => !holdsCode(navigator.userAgent);
export const mayOpen = (key: string): boolean => !asks() || openedNow().includes(whose(key));
export function openTheirs(key: string) {
  const k = whose(key);
  setPref(PREF, [...openedNow().filter((x) => x !== k), k].slice(-MOST));
}
// `key`: what it's on, or null for something of yours, which is never asked about.
export function useMayOpen(key: string | null): boolean {
  const [opened] = usePref<string[]>(PREF, NONE);
  return key === null || !asks() || (Array.isArray(opened) && opened.includes(whose(key)));
}
const NONE: string[] = [];
// What a page or a doc here is called in that, when it's someone else's.
export const theirsOn = (kind: "page" | "note", x: { id: string; mine?: boolean } | null | undefined): string | null => (x?.mine === false ? `${kind}:${x.id}` : null);
// And an HTML file, which is whoever's thread it's on. `mine`: said where the thread may not be here (an agent's page).
export function theirFile(f: { id: string; post?: string | null; mine?: boolean; who?: string | null }): { on: string; who: string | null } | null {
  const t = threadRow(f.post);
  return f.mine === false || t?.mine === false ? { on: `file:${f.id}`, who: (t && postOwner(t)) || f.who || null } : null;
}
