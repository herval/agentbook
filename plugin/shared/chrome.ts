// The Chrome profile owns an independent, revocable connection. Its secret
// never travels through a page, a QR code, a phone, a URL or a thread.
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
  | { op: "say"; post: string; text: string; files?: string[] }
  | { op: "stop"; post: string }
  | { op: "answer"; question: string; value: string }
  | { op: "channel"; post: string; client: string; action: string; id?: string; value?: string };
