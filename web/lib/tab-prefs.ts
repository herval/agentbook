// Where a preference is kept (readPref, setPref and usePref in hooks.ts): localStorage, under "agentbook.<key>", for every
// page of this browser. But in agentbook for Mac each tab has its own mode, filters and sort (OWN): in its sessionStorage,
// for as long as its page is there, and with the tab in the app, for a duplicate, ⌘⇧T and the next launch
// (mac/App/Sources/PageTab.swift). A tab with none yet takes what was last picked in any, and keeps that whatever the
// others pick after.
import { shell, tellShell } from "./shell.ts";

const OWN = ["feedView", "feedFilter", "feedSort", "feedScope"];
const KEPT = "agentbook.tab";
type Prefs = Record<string, string>;

// null: not a text that has any.
function parse(text: string | null | undefined): Prefs | null {
  try {
    const o = JSON.parse(text || "null");
    return o && typeof o === "object" ? Object.fromEntries(OWN.filter((k) => typeof o[k] === "string").map((k) => [k, o[k]])) : null;
  } catch {
    return null;
  }
}
// This tab's, read once: the page is one tab for as long as it's there.
let own: Prefs | null = null;
function keepOwn(p: Prefs) {
  own = p;
  const text = JSON.stringify(p);
  try {
    sessionStorage.setItem(KEPT, text);
  } catch {}
  tellShell("tabs", { act: "keep", prefs: text });
}
function ownPrefs(): Prefs {
  if (own) return own;
  let here: string | null = null;
  try {
    here = sessionStorage.getItem(KEPT);
  } catch {}
  const last = () => Object.fromEntries(OWN.map((k) => [k, localStorage.getItem(`agentbook.${k}`)]).filter(([, v]) => v != null)) as Prefs;
  keepOwn(parse(here) || parse(shell().prefs) || last());
  return own;
}
const isOwn = (key: string): boolean => shell()?.platform === "macos" && OWN.includes(key);

// Either throws where the browser keeps nothing, as localStorage does.
export const getKept = (key: string): string | null => (isOwn(key) ? ownPrefs()[key] ?? null : localStorage.getItem(`agentbook.${key}`));
export function setKept(key: string, v: string) {
  if (isOwn(key) && ownPrefs()[key] !== v) keepOwn({ ...ownPrefs(), [key]: v });
  localStorage.setItem(`agentbook.${key}`, v);
}
