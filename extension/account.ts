import { browserProtocol } from "../plugin/shared/browser.ts";
import { chromePairVersion } from "../plugin/shared/chrome.ts";
import type { ChromeAccount, ChromeCall, ChromeName, ChromePair } from "../plugin/shared/chrome.ts";
import type { BookReply, Call } from "./bridge.ts";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// Five minutes behind another tab, a panel's own timers run once a minute. The worker's always run (worker.ts).
export const pause = (ms: number): Promise<void> => typeof document === "undefined" || !document.hidden ? wait(ms) :
  chrome.runtime.sendMessage({ pause: ms }).then(() => {}, () => wait(ms));
export function bookOrigin(input: string) {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new Error("Enter the Agentbook URL.");
  }
  if (u.username || u.password || (u.protocol !== "https:" && !(u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))) {
    throw new Error("Use HTTPS or a local Agentbook URL.");
  }
  return u.origin;
}

// Chrome host patterns don't include ports. Always check the exact origin too.
export function hostAccess(url: string) {
  const u = new URL(url);
  return { origins: [u.protocol + "//" + u.hostname + "/*"] };
}
export function grant(...urls: string[]) {
  return chrome.permissions.request({ origins: [...new Set(urls.flatMap((url) => hostAccess(url).origins))] });
}

export class BookError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// The hub can't be reached just now: it restarts, the network dropped, or a proxy in front of it says so.
export const away = (e: Error) => e instanceof BookError && [0, 502, 503, 504].includes(e.status);

export interface Profile {
  id: string;
  origin: string;
  user: string;
}
export type Credential = { origin: string; secret: string };
type Saved = Profile & Credential;

export function profileFrom(value: unknown): Saved | undefined {
  const p = value as Partial<Saved> | undefined;
  if (p && typeof p.origin === "string" && typeof p.user === "string" && typeof p.id === "string" &&
      typeof p.secret === "string" && /^[A-Za-z0-9_-]{43}$/.test(p.secret) && bookOrigin(p.origin) === p.origin) return p as Saved;
}
export async function saved(): Promise<Saved | undefined> {
  const { connection } = await chrome.storage.local.get("connection");
  return profileFrom(connection);
}
export function forget(id: string) {
  return navigator.locks.request("agentbook-profile", async () => {
    if ((await saved())?.id === id) await chrome.storage.local.remove(["connection", "origin", "appearance", "always"]);
  });
}

const caller = (origin: string, secret: string) => ({ authorization: "Browser " + secret, "x-agentbook-hub": origin });

// A file attached in the panel. Its bytes are the whole request, so it has an address of its own.
export async function fetchFile({ origin, secret }: Credential, file: File) {
  if (bookOrigin(origin) !== origin) throw new BookError("Invalid Agentbook address.", 400);
  try {
    return await fetch(origin + "/api/chrome/file?" + new URLSearchParams({ name: file.name || "pasted.png" }), {
      method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
      headers: { "content-type": "application/octet-stream", ...caller(origin, secret) },
      body: file, signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new BookError("Couldn't send " + (file.name || "the picture") + " to " + new URL(origin).host + ".", 400);
  }
}

export async function fetchChrome({ origin, secret }: Credential, call: ChromeCall, signed?: object, signal?: AbortSignal) {
  if (bookOrigin(origin) !== origin) throw new BookError("Invalid Agentbook address.", 400);
  try {
    return await fetch(origin + "/api/chrome", {
      method: "POST", credentials: "omit", cache: "no-store", redirect: "error", keepalive: call.op === "cancel",
      headers: { "content-type": "application/json", ...caller(origin, secret) },
      body: JSON.stringify({ ...call, version: chromePairVersion, protocol: browserProtocol, signed }),
      signal: signal || AbortSignal.timeout(75_000),
    });
  } catch {
    throw new BookError("Couldn't reach " + new URL(origin).host + ".", 0);
  }
}

export function result<T>(r: BookReply): T {
  if (!r || r.status < 200 || r.status >= 300) {
    throw new BookError(r?.status === 404 ? "Update Agentbook to connect Chrome." : r?.data?.error || "Agentbook disconnected.", r?.status || 0);
  }
  return r.data as T;
}
export async function reply(response: Response): Promise<BookReply> {
  // One that breaks off halfway is the network's.
  const text = await response.text().catch(() => { throw new BookError("Couldn't reach " + new URL(response.url).host + ".", 0); });
  let data: BookReply["data"] | null = null;
  try { data = JSON.parse(text); } catch { /* not the hub's: a proxy's page, or another site's */ }
  if (!data) throw new BookError(response.status >= 502 && response.status <= 504 ? "Couldn't reach " + new URL(response.url).host + "." : "Check the Agentbook address.", response.status);
  return { status: response.status, data };
}
export async function pairing<T>(credential: Credential, call: ChromeCall) {
  return result<T>(await reply(await fetchChrome(credential, call)));
}

export async function begin(origin: string, way: "tab" | "phone") {
  const { os } = await chrome.runtime.getPlatformInfo();
  const names: Partial<Record<chrome.runtime.PlatformOs, ChromeName>> = {
    mac: "Chrome on macOS", win: "Chrome on Windows", linux: "Chrome on Linux", cros: "Chrome on ChromeOS",
  };
  const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const credential = { origin, secret };
  const pair = await pairing<ChromePair>(credential, { op: "begin", way, name: names[os] || "Chrome" });
  return { credential, ...pair };
}

export async function finish(credential: Credential, user: string) {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  return navigator.locks.request("agentbook-profile", async () => {
    if (await saved()) throw new Error("Chrome already connected. Reopen the panel.");
    // A successful handoff can lose its response on the way back. Recover
    // only the profile held by this credential and confirmed account.
    const { id } = await pairing<{ id: string }>(credential, { op: "finish", user }).catch(async e => {
      if (e.status !== 0) throw e;
      const prior = await pairing<Profile>(credential, { op: "check" }).catch(() => null);
      if (!prior || prior.user !== user) throw e;
      return prior;
    });
    const connection: Saved = { id, user, ...credential };
    try {
      await chrome.storage.local.set({ origin: credential.origin, connection });
    } catch (e) {
      await pairing(credential, { op: "disconnect" }).catch(() => {});
      throw e;
    }
  });
}

// Prefer an already open tab in the same window. Account discovery on an
// unknown site uses only activeTab and a page marker, never a host scan.
async function findTab(origin: string, windowId: number) {
  const matching = (await chrome.tabs.query({ url: hostAccess(origin).origins })).filter((tab) => {
    if (!tab.url || tab.incognito || tab.discarded) return false;
    const u = new URL(tab.url);
    return u.origin === origin && u.pathname === "/";
  });
  return matching.find(t => t.windowId === windowId && t.active) || matching.find(t => t.windowId === windowId) || matching[0];
}
export async function showHub(origin: string, windowId: number, at = "") {
  const current = await findTab(origin, windowId);
  const url = origin + "/" + at;
  if (!current?.id) return chrome.tabs.create({ url, windowId });
  await chrome.windows.update(current.windowId, { focused: true });
  return chrome.tabs.update(current.id, { active: true, ...(at ? { url } : {}) });
}

export async function activeHub(windowId: number) {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab?.id || tab.incognito || !tab.url || new URL(tab.url).pathname !== "/") return;
  const origin = bookOrigin(tab.url);
  const [page] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, world: "ISOLATED",
    func: () => document.querySelector('meta[name="apple-mobile-web-app-title"][content="agentbook"]') ? location.origin : "",
  });
  if (page?.result === origin) return origin;
}

export async function onHub(origin: string, windowId: number, call: Call) {
  const existing = await findTab(origin, windowId);
  const tab = existing || await chrome.tabs.create({ url: origin, active: false, windowId });
  const tabId = tab.id!;
  let documentId: string | undefined;
  let prior: chrome.tabs.Tab | undefined;
  async function focus() {
    [prior] = await chrome.tabs.query({ active: true, windowId });
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    await pause(80);
  }
  try {
    for (let i = 0; i < 80; i++) {
      const t = await chrome.tabs.get(tabId);
      if (t.status === "complete" && t.url?.startsWith(origin + "/")) {
        const [frame] = await chrome.scripting.executeScript({ target: { tabId }, files: ["bridge.js"], world: "ISOLATED" });
        if (frame?.documentId) { documentId = frame.documentId; break; }
      }
      await pause(125);
    }
    if (!documentId) throw new Error("Couldn't open " + origin + ".");
    const send = (request: Call): Promise<BookReply> => chrome.tabs.sendMessage(tabId, request, { documentId })
      .catch(() => { throw new BookError("Agentbook tab closed. Connect again.", 0); });
    if (call.op === "sign") await focus();
    const first = await send(call);
    if (first?.status === 428 && call.op === "authorize") {
      await focus();
      return await send({ ...call, focused: true });
    }
    return first;
  } finally {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (prior?.id && current?.active && prior.id !== tabId) {
      await chrome.tabs.update(prior.id, { active: true }).catch(() => {});
      await chrome.windows.update(prior.windowId, { focused: true }).catch(() => {});
    }
    if (!existing && documentId && current?.url === origin + "/") {
      const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
      if (frame?.documentId === documentId) await chrome.tabs.remove(tabId).catch(() => {});
    }
  }
}

export async function accountAt(origin: string, windowId: number) {
  const r = await onHub(origin, windowId, { op: "account", origin });
  if (r?.status === 401) throw new BookError("Sign in to Agentbook.", 401);
  const account = result<ChromeAccount & { version: number }>(r);
  if (account?.version !== chromePairVersion || !account.user || !account.username) throw new Error("Update Agentbook to connect Chrome.");
  return account;
}
