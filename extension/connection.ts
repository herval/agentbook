import { browserProtocol } from "../plugin/shared/browser.ts";
import type { BrowserHome, BrowserRequest } from "../plugin/shared/browser.ts";
import type { ThreadQ, Said } from "../plugin/shared/api.ts";
import type { BookReply, Call } from "./bridge.ts";

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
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

export class Book {
  origin: string;
  tab: number;
  documentId: string;
  user?: string;

  constructor(origin: string, tab: number, id: string) {
    this.origin = origin;
    this.tab = tab;
    this.documentId = id;
  }

  // Connect to the user's chosen site only. No content scripts on startup.
  static async connect(origin: string, windowId: number) {
    const matching = (await chrome.tabs.query({ url: hostAccess(origin).origins })).filter((tab) => {
      if (!tab.url || tab.incognito) return false;
      const u = new URL(tab.url);
      return u.origin === origin && u.pathname === "/" && !tab.discarded;
    });
    const tab = matching.find((t) => t.windowId === windowId) || matching[0] || await chrome.tabs.create({ url: origin, active: false, windowId });
    const id = tab.id!;
    for (let i = 0; i < 80; i++) {
      const t = await chrome.tabs.get(id);
      if (t.status === "complete" && t.url?.startsWith(origin + "/")) {
        const [frame] = await chrome.scripting.executeScript({ target: { tabId: id }, files: ["bridge.js"], world: "ISOLATED" });
        if (frame?.documentId) return new Book(origin, id, frame.documentId);
      }
      await pause(125);
    }
    throw new Error("Couldn't open " + origin + ".");
  }

  async request<T>(path: string, body?: object): Promise<T> {
    const send = (focused = false): Promise<BookReply> => {
      const message: Call = { path, body, user: this.user, origin: this.origin, focused };
      return chrome.tabs.sendMessage(this.tab, message, { documentId: this.documentId }).catch(() => {
        throw new BookError("Agentbook tab closed or reloaded.", 0);
      });
    };
    let r = await send();
    if (r?.status === 428 && body) {
      const current = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
      await this.show();
      try {
        r = await send(true);
      } finally {
        if (current?.id && (await chrome.tabs.get(this.tab).catch(() => null))?.active) {
          await chrome.tabs.update(current.id, { active: true }).catch(() => {});
          await chrome.windows.update(current.windowId, { focused: true }).catch(() => {});
        }
      }
    }
    if (!r || r.status < 200 || r.status >= 300) {
      const message = r?.status === 401 ? "Sign in to Agentbook." : r?.status === 404 && path === "/api/browser" ? "Update Agentbook to connect Chrome." : r?.data?.error || "Agentbook disconnected.";
      throw new BookError(message, r?.status || 0);
    }
    return r.data as T;
  }

  async show(post?: string) {
    const current = await chrome.tabs.get(this.tab).catch(() => null);
    const url = this.origin + "/" + (post ? "#/threads/" + encodeURIComponent(post) : "");
    if (!current?.url?.startsWith(this.origin + "/")) return chrome.tabs.create({ url });
    await chrome.windows.update(current.windowId, { focused: true });
    return chrome.tabs.update(this.tab, { active: true, ...(post ? { url } : {}) });
  }

  async home() {
    const data = await this.request<BrowserHome>("/api/browser");
    if (data.protocol !== browserProtocol || !data.user || !Array.isArray(data.agents) || !Array.isArray(data.threads)) throw new Error("Update Agentbook to connect Chrome.");
    if (this.user && this.user !== data.user) throw new BookError("Account changed. Reconnect Chrome.", 403);
    this.user = data.user;
    return data;
  }

  async start(agent: string, prompt: string) {
    const r = await this.request<Said>("/api/launch", { agent, prompt, browser: true, people: [] });
    if (!r.lid) throw new Error("No launch ID from Agentbook.");
    return r.lid;
  }

  async waitForThread(lid: string, active: () => boolean) {
    for (let i = 0; active() && i < 120; i++) {
      const launch = await this.launch(lid);
      if (launch.error) throw new Error(launch.error);
      if (launch.post) return launch.post;
      if (launch.waiting) throw new Error("Thread queued. " + launch.waiting + " is offline.");
      await pause(i < 10 ? 300 : 1000);
    }
    throw new Error("Thread launch pending. Check Threads.");
  }

  launch(lid: string) {
    return this.request<{ post: string | null; waiting: string | null; error: string | null }>("/api/browser?launch=" + encodeURIComponent(lid));
  }
  reply(post: string, text: string) {
    return this.request<Said>("/api/sessions/" + encodeURIComponent(post) + "/messages", { text, browser: true });
  }
  stop(post: string) {
    return this.request<Said>("/api/sessions/" + encodeURIComponent(post) + "/stop", {});
  }
  answer(id: string, value: string) {
    return this.request<Said>("/api/questions/" + encodeURIComponent(id) + "/answer", { value });
  }
  thread(post: string, before?: string, live?: string) {
    const query = new URLSearchParams({ n: "50", ...(before ? { before } : {}), ...(live ? { live } : {}) });
    return this.request<ThreadQ>("/api/q/thread/" + encodeURIComponent(post) + "?" + query);
  }
  channel(post: string, client: string, op: "next" | "claim" | "refuse" | "answer" | "close", id?: string, value?: string) {
    return this.request<{ request?: BrowserRequest }>("/api/browser/" + encodeURIComponent(post), { protocol: browserProtocol, client, op, id, value });
  }
}
