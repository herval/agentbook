// What a person allowed a thread to do in a paired Chrome with no panel open: tabs of its own, once for the thread, and
// each button that pays, deletes, sends or publishes. The thread's machine asks the question, as it does every other, but
// a yes counts only as this server hears the person give it, on a question that says just what was asked for here.
import { uuidv7 } from "../../plugin/shared/ids.ts";
import type { WorkNeed } from "../../plugin/shared/browser.ts";
import type { Question } from "../../plugin/shared/types.ts";
import { storage } from "../core/state.ts";
import { BrowserTables } from "../storage/browsers.ts";
import type { AllowRow } from "../storage/browsers.ts";

export const browsers = storage.use(BrowserTables);

const KEY = "chrome:";
// How long a no stands, so an agent can't ask again and again.
const NO_MS = 3600e3;
export interface BrowserAsk {
  key: string;
  title: string;
  detail: string;
  preview: string;
  options: string[];
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const line = (s: string) => s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();

function wording(name: string, act: string, url: string): Omit<BrowserAsk, "key"> {
  if (!act) return { title: `Browse in ${name}?`, detail: "New tabs on any site, signed in as you, until you press Stop or archive the thread.", preview: url, options: ["Allow", "Don't allow"] };
  const need = JSON.parse(act) as WorkNeed;
  const label = `“${cut(line(need.label), 100)}” on ${new URL(need.page).host}?`;
  const [title, ...options] = {
    click: ["Click " + label, "Click", "Don't click"],
    Enter: ["Press Enter in " + label, "Press Enter", "Don't press"],
    Delete: ["Press Delete on " + label, "Press Delete", "Don't press"],
    drop: ["Drop on " + label, "Drop", "Don't drop"],
    dialog: ["Answer OK to " + label, "Answer OK", "Don't answer"],
  }[need.by || "click"];
  return { title, detail: "", preview: cut([need.page, need.link && need.link !== need.page ? "Opens " + need.link : ""].filter(Boolean).join("\n"), 1000), options };
}
// What the worker says it needs, checked: null for anything else.
export function needOf(raw: string): string | null {
  try {
    const { page, label, link, by } = JSON.parse(raw) as WorkNeed;
    if (typeof label !== "string" || !label || !/^https?:$/.test(new URL(page).protocol) || (link !== undefined && typeof link !== "string") || (by !== undefined && !["Enter", "Delete", "drop", "dialog"].includes(by))) return null;
    return JSON.stringify({ page, label, ...(link && { link }), ...(by && { by }) }) === raw ? raw : null;
  } catch {
    return null;
  }
}

type Who = { user: string; post: string; browser: string };
// Whether the person allowed it. `act`: "" for the thread's own tabs, or a WorkNeed. A no: said so, for an hour.
export function allowed(who: Who, act: string): AllowRow | "no" | null {
  const row = browsers.allow(who.post, who.browser, act);
  if (!row || row.user_id !== who.user) return null;
  if (row.answer === "yes") return row;
  return row.answer === "no" && Date.parse(row.at) > Date.now() - NO_MS ? "no" : null;
}
// The question that asks for it. Asked again while it's open, it's the same one.
export function askFor(who: Who, act: string, url = ""): BrowserAsk {
  const name = browsers.of(who.user).find((b) => b.id === who.browser)?.name || "Chrome";
  const open = browsers.allow(who.post, who.browser, act);
  const says = wording(name, act, cut(url, 1000));
  const id = open && !open.answer ? open.id : uuidv7();
  browsers.putAllow({ id, user_id: who.user, post: who.post, browser: who.browser, act, says: JSON.stringify(says), answer: null, at: new Date().toISOString() });
  return { key: KEY + id, ...says };
}
// The person answered a question. Only one that reads as it was asked for here: an agent can write a question too.
export function browserAnswered(user: string, post: string, q: Question, value: string): void {
  const row = q.key?.startsWith(KEY) && browsers.allowById(q.key.slice(KEY.length));
  if (!row || row.answer || row.user_id !== user || row.post !== post || q.kind !== "approve") return;
  const says = JSON.parse(row.says) as Omit<BrowserAsk, "key">;
  if (q.title !== says.title || q.detail !== says.detail || q.preview !== says.preview || q.options.map((o) => o.label).join("\n") !== says.options.join("\n")) return;
  browsers.answerAllow(row.id, value === says.options[0] ? "yes" : "no", new Date().toISOString());
}
// A yes to a button is for one press.
export const spent = (row: AllowRow) => browsers.dropAllow(row.id);
export const unspent = (row: AllowRow) => browsers.putAllow(row);
// Stopped, archived or no longer private: the thread asks again.
// `whenEnded`: what ends with that (browser.ts).
const ends = new Set<(post: string) => void>();
export const whenEnded = (f: (post: string) => void) => void ends.add(f);
export function endBrowsing(post: string) {
  browsers.dropAllows(post);
  for (const f of ends) f(post);
}
