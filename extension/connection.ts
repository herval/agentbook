import { browserProtocol } from "../plugin/shared/browser.ts";
import type { BrowserFound, BrowserHome, BrowserRequest } from "../plugin/shared/browser.ts";
import type { ChromeCall, ChromeStart, PageNeeds, PresetChange, ThreadSetting } from "../plugin/shared/chrome.ts";
import type { ThreadQ, Said } from "../plugin/shared/api.ts";
import { BookError, fetchChrome, fetchFile, forget, onHub, pause, reply, result, saved, showHub } from "./account.ts";
import type { Profile } from "./account.ts";
export { away, BookError, grant, hostAccess, pause } from "./account.ts";

// The one kind of command each call may ask a passkey for.
const commands = { start: "post.start", say: "post.deliver", stop: "post.stop", answer: "post.answer" };
const commandOf = (call: ChromeCall) => call.op === "set" ? "post." + call.what : commands[call.op as keyof typeof commands];

// Its address is good on this page alone.
export type Picture = { src: string; width: number; height: number };

export class Book {
  readonly origin: string;
  readonly user: string;
  readonly id: string;
  readonly windowId: number;
  private readonly pictures = new Map<string, Promise<Picture>>();

  constructor({ origin, user, id }: Profile, windowId: number) {
    this.origin = origin;
    this.user = user;
    this.id = id;
    this.windowId = windowId;
  }

  // A panel or worker from a previous connection must never use a replacement.
  private async as(send: (profile: NonNullable<Awaited<ReturnType<typeof saved>>>) => Promise<Response>) {
    const profile = await saved();
    if (!profile || profile.id !== this.id || profile.origin !== this.origin || profile.user !== this.user) {
      throw new BookError("Browser disconnected.", 401);
    }
    const response = await send(profile);
    if (response.status === 401) await forget(this.id);
    return response;
  }
  fetch(call: ChromeCall, signed?: object, signal?: AbortSignal) {
    return this.as(profile => fetchChrome(profile, call, signed, signal));
  }
  async request<T>(call: ChromeCall) {
    let r = await reply(await this.fetch(call));
    if (r.status === 428 && r.data.sign && r.data.keys && commandOf(call)) {
      const { sign, keys } = r.data;
      if (sign.kind !== commandOf(call)) throw new Error("Unexpected signing request.");
      const { sig } = result<{ sig: object }>(await onHub(this.origin, this.windowId, { op: "sign", origin: this.origin, sign, keys }));
      r = await reply(await this.fetch(call, { envelope: sign, sig }));
    }
    return result<T>(r);
  }
  show(post?: string) {
    return showHub(this.origin, this.windowId, post && "#/threads/" + encodeURIComponent(post));
  }
  // One of the app's own links: "#/notes/…".
  follow(link: string) {
    return showHub(this.origin, this.windowId, link);
  }
  addWorkspace() {
    return showHub(this.origin, this.windowId, "#/workspaces/new");
  }
  async disconnect() {
    await this.request({ op: "disconnect" });
    await forget(this.id);
  }
  async home() {
    const data = await this.request<BrowserHome>({ op: "home" });
    if (data.protocol !== browserProtocol || !data.user || !Array.isArray(data.agents) || !Array.isArray(data.threads)) throw new Error("Update Agentbook to connect Chrome.");
    if (this.user !== data.user) throw new BookError("Account changed. Reconnect Chrome.", 403);
    return data;
  }
  // Threads by what's in them. A hub from before the search refuses the call.
  async search(q: string) {
    try {
      return (await this.request<BrowserFound>({ op: "search", q })).threads;
    } catch (e) {
      throw e.status === 403 ? new Error("Update Agentbook to search messages.") : e;
    }
  }
  async start(agent: string, prompt: string, how?: ChromeStart, files?: string[]) {
    const r = await this.request<Said>({ op: "start", agent, prompt, with: how, files });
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
    return this.request<{ post: string | null; waiting: string | null; error: string | null }>({ op: "launch", lid });
  }
  // `onPage`: from what waits on a web page (PageNeed).
  reply(post: string, text: string, files?: string[], onPage?: { need: string; own?: string }) {
    return this.request<Said>({ op: "say", post, text, files, ...onPage });
  }
  // The ids the hub gave the files, for the message they go with.
  async upload(files: File[]) {
    const ids: string[] = [];
    for (const file of files) ids.push(result<{ id: string }>(await reply(await this.as(profile => fetchFile(profile, file)))).id);
    return ids;
  }
  branches(machine: string, root: string) {
    return this.request<object>({ op: "branches", machine, root });
  }
  presets(change: PresetChange) {
    return this.request<object>({ op: "presets", change });
  }
  set(post: string, what: ThreadSetting, value: string) {
    return this.request<Said>({ op: "set", post, what, value });
  }
  stop(post: string) {
    return this.request<Said>({ op: "stop", post });
  }
  // Without a value, the question is skipped.
  answer(question: string, value?: string) {
    return this.request<Said>({ op: "answer", question, ...(value === undefined ? { skip: true } : { value }) });
  }
  // What waits on web pages: with what the caller has (`known`), once something else does, or in 20 seconds.
  needs(known?: string) {
    return this.request<PageNeeds>({ op: "needs", known });
  }
  thread(post: string, before?: string) {
    return this.request<ThreadQ>({ op: "thread", post, before });
  }
  // A picture of a thread's, whole, so it takes its room at once. Kept, as the reply that takes one draws it anew. A
  // hub from before this refuses the call.
  picture(post: string, file: string) {
    let at = this.pictures.get(file);
    if (!at) {
      at = this.fetch({ op: "picture", post, file }).then(async (r) => {
        if (!r.ok) return result<Picture>(await reply(r));
        const img = new Image();
        img.src = URL.createObjectURL(await r.blob());
        await img.decode();
        return { src: img.src, width: img.naturalWidth, height: img.naturalHeight };
      });
      at.catch(() => this.pictures.delete(file));
      this.pictures.set(file, at);
    }
    return at;
  }
  // The threads that want a browser, once one does, or none in 20 seconds.
  async work(idle?: number) {
    return (await this.request<{ posts: string[] }>({ op: "work", idle })).posts;
  }
  channel(post: string, client: string, action: "next" | "claim" | "refuse" | "needs" | "still" | "answer" | "close", id?: string, value?: string, back?: boolean) {
    return this.request<{ request?: BrowserRequest }>({ op: "channel", post, client, action, id, value, back });
  }
}
