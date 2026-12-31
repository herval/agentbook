// The Chrome profile owns an independent, revocable connection. Its secret
// never travels through a page, a QR code, a phone, a URL or a thread.
import type { ThemeId } from "./themes.ts";
import type { Agent, Message, Question, WebPage } from "./types.ts";

export const chromePairVersion = 1;
export const chromeNames = ["Chrome on macOS", "Chrome on Windows", "Chrome on Linux", "Chrome on ChromeOS", "Chrome"] as const;
export type ChromeName = typeof chromeNames[number];

export interface ChromeAccount {
  user: string;
  username: string;
}
export interface PairedBrowser {
  id: string;
  name: string;
  created: string;
  seen: string;
}
export interface ChromePair {
  id: string;
  until: string;
  link?: string;
}
export type PairProgress =
  | { state: "waiting" | "over" }
  | { state: "asking"; number: string }
  | ({ state: "approved"; number?: string } & ChromeAccount);

// A scan identifies the hub and a one-time request. The phone signs only
// after the person checks the number and explicitly approves that request.
export interface BrowserApproval {
  v: 1;
  kind: "browser.pair";
  origin: string;
  code: string;
  browser: string;
  name: string;
}

// How and where a new thread runs, as the box's chips say: the hub checks each against what the page lists.
export interface ChromeStart {
  model?: string;
  effort?: string;
  mode?: string;
  root?: string;
  worktree?: boolean;
  branch?: string;
  clone?: string;
  page?: string;
  group?: string;
  // The preset picked, whose name the thread takes.
  bird?: string;
}
// A change to the person's presets, one at a time (/api/me/presets).
export type PresetChange = { save: object } | { remove: string } | { rename: string; to: string } | { used: string };
export const threadSettings = ["model", "effort", "mode"] as const;
export type ThreadSetting = typeof threadSettings[number];

// Something that waits for the person and is about a web page, which the extension shows on that page (extension/needs.ts):
// a question of an agent's, or the reply that left them something to do.
export interface PageNeed {
  // The same for as long as that waits: "q:<question>", or "t:<thread>:<when it was said>".
  key: string;
  // Where it shows: the page it's about, and those its steps are on.
  pages: WebPage[];
  at: string;
  thread: { id: string; title: string; label: string };
  agent: Pick<Agent, "id" | "name" | "kind" | "avatar" | "avatar_default">;
  question?: Question;
  reply?: Message;
}
export interface PageNeeds {
  needs: PageNeed[];
  // The pages the person's agents are at work on right now, in any browser: nothing shows there meanwhile.
  working: WebPage[];
  theme?: ThemeId;
  // What the next call says it has (`known`), to be answered once there's something else.
  rev: string;
}

export type ChromeCall =
  | { op: "begin"; way: "tab" | "phone"; name: ChromeName }
  | { op: "poll" | "cancel" }
  | { op: "finish"; user: string }
  | { op: "home" | "check" | "disconnect" }
  | { op: "launch"; lid: string }
  | { op: "search"; q: string }
  | { op: "start"; agent: string; prompt: string; with?: ChromeStart; files?: string[] }
  | { op: "branches"; machine: string; root: string }
  | { op: "presets"; change: PresetChange }
  | { op: "set"; post: string; what: ThreadSetting; value: string }
  | { op: "watch"; post: string }
  | { op: "thread"; post: string; before?: string }
  // The bytes of a picture in the thread.
  | { op: "picture"; post: string; file: string }
  // `need`: from what waits on a web page, by its key. `own`: what the person wrote of it, "" for a button their agent made.
  | { op: "say"; post: string; text: string; files?: string[]; need?: string; own?: string }
  | { op: "stop"; post: string }
  | { op: "answer"; question: string; value?: string; skip?: boolean }
  | { op: "needs"; known?: string }
  // Which threads want this Chrome with no panel open: answered once one does, or in 20 seconds. `idle`: the
  // milliseconds since the person last had Chrome in front.
  | { op: "work"; idle?: number }
  // `back`: from the worker, with no panel open.
  | { op: "channel"; post: string; client: string; action: string; id?: string; value?: string; back?: boolean };
