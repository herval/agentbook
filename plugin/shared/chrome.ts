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

export type ChromeCall =
  | { op: "begin"; way: "tab" | "phone"; name: ChromeName }
  | { op: "poll" | "cancel" }
  | { op: "finish"; user: string }
  | { op: "home" | "check" | "disconnect" }
  | { op: "launch"; lid: string }
  | { op: "start"; agent: string; prompt: string }
  | { op: "watch"; post: string }
  | { op: "thread"; post: string; before?: string }
  | { op: "say"; post: string; text: string }
  | { op: "stop"; post: string }
  | { op: "answer"; question: string; value: string }
  | { op: "channel"; post: string; client: string; action: string; id?: string; value?: string };
