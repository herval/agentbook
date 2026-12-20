// What the app server (plugin/appserver/main.ts) and the page (server/connected-apps.ts) say to each other, a JSON line
// each way through the agentbook-cli that started it. The app server is a program apart, so this is all it ever hears of
// agentbook: whether sign-in is open, which access tokens are good (as hashes), its tools' names and shapes, and answers.
// design/connected-apps.md has the whole of it.

import crypto from "node:crypto";

// The apps that can connect, by the host their OAuth client document (CIMD) is on: under /oauth/ there, as Claude's and
// ChatGPT's are. `back`: the hosts they take people back to once signed in.
export const APP_HOSTS: Record<string, { name: string; back: string[] }> = {
  "claude.ai": { name: "Claude", back: ["claude.ai", "claude.com"] },
  "chatgpt.com": { name: "ChatGPT", back: ["chatgpt.com"] },
};
// Which app a client is, from its id (its document's address), or null.
export function appOf(clientId: string): (typeof APP_HOSTS)[string] | null {
  try {
    const u = new URL(clientId);
    return u.href === clientId && u.protocol === "https:" && !u.port && !u.username && !u.password && !u.search && !u.hash && u.pathname.startsWith("/oauth/") && Object.hasOwn(APP_HOSTS, u.hostname) ? APP_HOSTS[u.hostname] : null;
  } catch {
    return null;
  }
}
// Whether an app's sign-in may come back at this address.
export function backOk(app: { back: string[] }, redirect: string): boolean {
  try {
    const u = new URL(redirect);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && !u.hash && app.back.includes(u.hostname);
  } catch {
    return false;
  }
}

// The most a call's body holds, and what a sign-in sends.
export const CALL_MAX = 128 * 1024;
export const FORM_MAX = 16 * 1024;
// Calls a minute for one app, and how many it may have going at once.
export const CALLS_A_MINUTE = 60;
export const AT_ONCE = 8;
// How long the page has to answer: a sign-in (an app gives a token 10 seconds), and a call.
export const SIGNIN_MS = 8e3;
export const ANSWER_MS = 45e3;
// A PKCE challenge (S256), and the verifier it's of.
export const CHALLENGE = /^[\w-]{43}$/;
export const VERIFIER = /^[\w.~-]{43,128}$/;

export interface AppTool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: boolean };
}
// What an app sends with its sign-in, and for its tokens.
export interface SignInAsk {
  client: string;
  redirect: string;
  challenge: string;
  state: string | null;
}
export interface TokenAsk {
  grant_type?: string;
  code?: string;
  redirect_uri?: string;
  client_id?: string;
  code_verifier?: string;
  refresh_token?: string;
  resource?: string;
}
export type ToAppServer =
  // `standins`: where a host's client documents are in a test, instead of on that host.
  | { t: "start"; port: number; tools: AppTool[]; instructions: string; version: string; standins?: Record<string, string> }
  // `base`: its public address, without a path (null: none yet). `signin`: until when an app can sign in (ms). `apps`:
  // whether one is connected. Outside both, everything is a 404.
  | { t: "state"; base: string | null; signin: number; apps: boolean; tokens: AccessToken[] }
  | { t: "answer"; id: number; to?: string; status?: number; body?: Record<string, unknown>; text?: string; error?: boolean };
export type Answer = Omit<Extract<ToAppServer, { t: "answer" }>, "t" | "id">;
export interface AccessToken {
  hash: string;
  app: string;
  until: number;
}
export type FromAppServer =
  | { t: "up"; port: number }
  | { t: "down"; error: string }
  | { t: "log"; line: string }
  | ({ t: "signin"; id: number } & SignInAsk)
  | { t: "token"; id: number; ask: TokenAsk }
  // A call with an access token it was told of, by the token's hash.
  | { t: "call"; id: number; token: string; tool: string; args: Record<string, unknown> };
export type AppAsk = Extract<FromAppServer, { id: number }>;

export const hashToken = (token: string): string => crypto.createHash("sha256").update(token).digest("hex");
