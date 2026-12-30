// Works in a tab through Chrome's debugger, as a person's own mouse and keyboard would: a page can't tell the input
// from theirs, and a tab behind another takes it too. Where to press, and whether to, is steps.ts's to say.
import { pause } from "./account.ts";

export interface Dialog { type: string; message: string; by: chrome.debugger.DebuggerSession;
  // The person allowed the press that opened it.
  allowed?: boolean }
export type Point = { x: number; y: number };
// A page in the tab, as the debugger has it: `x` and `y`, where it starts in what its session's input is measured from.
export interface Place extends Point { session: chrome.debugger.DebuggerSession; load: string }
interface Frame { session: chrome.debugger.DebuggerSession; id: string; url: string; load: string; root: boolean }
export interface Heard { at: string; kind: string; text: string }
// Chrome doesn't let the permission be asked for later on, so an Agentbook without it works by script alone.
export const real = () => !!chrome.debugger;

// With the computer's screen asleep Chrome draws nothing in any window. Clicks, keys and reading go on. Chrome answers
// for a mouse that only moves with the next frame, or after 5 seconds; a picture of the page never comes. A page that has
// never been drawn drops its input until then, so the first move on each page is waited for whole.
const FRAME = 250;
const SHOT = 10e3;
const version = "1.3";
const keys: Record<string, [code: number, text?: string]> = {
  Enter: [13, "\r"], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], Space: [32, " "], Home: [36], End: [35],
  PageUp: [33], PageDown: [34], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40],
};
const modifiers: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

export class DebugTab {
  readonly tab: number;
  dialog?: Dialog;
  // The page asked for a file. Chrome's own box for one stays shut: it would come up in front of the person.
  files = false;
  console: Heard[] = [];
  network: Heard[] = [];
  private listens = new Set<string>();
  private requests = new Map<string, string>();
  detached?: string;
  // What Chrome hasn't answered yet.
  doing?: string;
  // Left so to the end of a call: the next one starts over.
  stuck = false;
  private children = new Map<string, chrome.debugger.DebuggerSession>();
  private opened = new Set<() => void>();
  // The pages, each by its load, that have taken input.
  private awake = new Set<string>();

  private constructor(tab: number) {
    this.tab = tab;
    chrome.debugger.onEvent.addListener(this.hear);
    chrome.debugger.onDetach.addListener(this.lost);
  }

  // Also after Chrome restarted the worker, when the debugger may still be on the tab.
  static async on(tab: number) {
    const t = new DebugTab(tab);
    try {
      const held = (await chrome.debugger.getTargets()).some((x) => x.tabId === tab && x.attached);
      // Attached by us, or by DevTools: only a command tells.
      if (!held || !await t.send("Page.enable").then(() => true, () => false)) await chrome.debugger.attach({ tabId: tab }, version);
      await t.send("Page.enable");
      await t.send("Page.setInterceptFileChooserDialog", { enabled: true });
      // Without this a tab behind another isn't drawn, and holds on to its input until somebody looks.
      await t.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      // Off first: the frames already there are told of only as this goes on.
      const follow = { waitForDebuggerOnStart: false, flatten: true };
      await t.send("Target.setAutoAttach", { ...follow, autoAttach: false });
      await t.send("Target.setAutoAttach", { ...follow, autoAttach: true });
      return t;
    } catch (e) {
      t.forget();
      throw e;
    }
  }
  async off() {
    this.forget();
    await chrome.debugger.detach({ tabId: this.tab }).catch(() => {});
  }
  private forget() {
    chrome.debugger.onEvent.removeListener(this.hear);
    chrome.debugger.onDetach.removeListener(this.lost);
  }

  private hear = (from: chrome.debugger.DebuggerSession, method: string, params?: any) => {
    if (from.tabId !== this.tab) return;
    const note = (list: Heard[], kind: string, text: string) => {
      list.push({ at: new Date().toISOString(), kind, text: text.slice(0, 500) });
      if (list.length > 200) list.shift();
    };
    if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") {
      const child = { tabId: this.tab, sessionId: params.sessionId };
      this.children.set(params.sessionId, child);
      void this.send("Page.enable", {}, child).then(() => this.send("Page.setInterceptFileChooserDialog", { enabled: true }, child)).catch(() => {});
    }
    if (method === "Target.detachedFromTarget") this.children.delete(params.sessionId);
    if (method === "Page.fileChooserOpened") this.files = true;
    if (method === "Page.javascriptDialogOpening" && !this.dialog) {
      this.dialog = { type: params.type, message: params.message, by: from };
      for (const f of this.opened) f();
    }
    if (method === "Page.javascriptDialogClosed") this.dialog = undefined;
    if (method === "Runtime.consoleAPICalled") note(this.console, params.type, params.args.map((a: any) => a.value ?? a.description ?? a.type).join(" "));
    if (method === "Runtime.exceptionThrown") note(this.console, "error", params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    if (method === "Log.entryAdded") note(this.console, params.entry.level, params.entry.text);
    // Addresses without their query. Never what went in one or came back.
    const short = (url: string) => url.split(/[?#]/)[0].slice(0, 300);
    if (method === "Network.requestWillBeSent" && /^https?:/.test(params.request.url)) {
      this.requests.set(params.requestId, params.request.method + " " + short(params.request.url));
      if (this.requests.size > 500) this.requests.delete(this.requests.keys().next().value!);
    }
    const was = this.requests.get(params?.requestId);
    if (method === "Network.responseReceived" && was) note(this.network, params.type, was + " " + params.response.status);
    if (method === "Network.loadingFailed" && was) note(this.network, params.type, was + " " + params.errorText);
  };
  // From the first time they're asked for. Chrome tells what the console had before that too.
  async listen(to: "console" | "network") {
    if (this.listens.has(to)) return this[to];
    this.listens.add(to);
    for (const domain of to === "console" ? ["Runtime", "Log"] : ["Network"]) await this.send(domain + ".enable");
    await pause(100);
    return this[to];
  }
  private lost = (from: chrome.debugger.Debuggee, reason: string) => {
    if (from.tabId !== this.tab) return;
    this.detached = reason;
    this.forget();
  };

  private async send(method: string, params: object = {}, session: chrome.debugger.DebuggerSession = { tabId: this.tab }): Promise<any> {
    if (this.detached) throw new Error("Chrome took Agentbook's control of the tab away.");
    this.doing = method;
    const r = await chrome.debugger.sendCommand(session, method, params as Record<string, unknown>);
    this.doing = undefined;
    return r;
  }
  // Input that opens a dialog gets no answer until the dialog is closed.
  private async input(method: string, params: object, session?: chrome.debugger.DebuggerSession) {
    let open = () => {};
    const dialog = new Promise<void>((done) => { open = done; });
    this.opened.add(open);
    try {
      const sent = this.send(method, params, session);
      sent.catch(() => {});
      await Promise.race([sent, dialog]);
    } finally {
      this.opened.delete(open);
    }
  }

  // Does what has the page answer: gives up once a dialog holds the page.
  async unless<T>(work: Promise<T>): Promise<T> {
    let open = () => {};
    const dialog = new Promise<never>((_, no) => { open = () => no(new Error(this.said())); });
    dialog.catch(() => {});
    if (this.dialog) open();
    this.opened.add(open);
    work.catch(() => {});
    try {
      return await Promise.race([work, dialog]);
    } finally {
      this.opened.delete(open);
    }
  }
  said() {
    return `The page shows a dialog: “${this.dialog?.message.slice(0, 200)}”. Answer with dialog first.`;
  }

  private async frames(): Promise<Frame[]> {
    const all: Frame[] = [];
    for (const session of [{ tabId: this.tab }, ...this.children.values()]) {
      const tree = await this.send("Page.getFrameTree", {}, session).catch(() => null);
      const walk = (n: any, root: boolean) => {
        all.push({ session, root, id: n.frame.id, url: n.frame.url + (n.frame.urlFragment || ""), load: n.frame.loaderId });
        n.childFrames?.forEach((c: any) => walk(c, false));
      };
      if (tree) walk(tree.frameTree, true);
    }
    return all;
  }
  // `url`: the embedded page's address; none, the tab's own page.
  async place(url?: string): Promise<Place> {
    const all = await this.frames();
    if (!all.length) throw new Error("Page changed. Read the tab again.");
    if (url === undefined) return { ...all[0], x: 0, y: 0 };
    const [f, twin] = all.slice(1).filter((f) => f.url === url);
    if (!f) throw new Error("Frame changed. List frames again.");
    if (twin) throw new Error("Two embedded pages have the same address.");
    if (f.root) return { ...f, x: 0, y: 0 };
    const { backendNodeId } = await this.send("DOM.getFrameOwner", { frameId: f.id }, f.session);
    const { model } = await this.send("DOM.getBoxModel", { backendNodeId }, f.session);
    return { ...f, x: model.content[0], y: model.content[1] };
  }

  private mouse(type: string, at: Point, session: chrome.debugger.DebuggerSession, more: object = {}) {
    return this.input("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, ...more }, session);
  }
  private on(place: Place, at: Point): Point {
    return { x: place.x + at.x, y: place.y + at.y };
  }
  async move(place: Place, at: Point) {
    const moved = this.mouse("mouseMoved", this.on(place, at), place.session);
    moved.catch(() => {});
    await (this.awake.has(place.load) ? Promise.race([moved, pause(FRAME)]) : moved);
    this.awake.add(place.load);
  }
  // Once the mouse is there.
  async press(place: Place, at: Point, double = false) {
    const to = this.on(place, at);
    for (let clickCount = 1; clickCount <= (double ? 2 : 1) && !this.dialog; clickCount++) {
      const left = { button: "left", clickCount };
      await this.mouse("mousePressed", to, place.session, { ...left, buttons: 1 });
      if (!this.dialog) await this.mouse("mouseReleased", to, place.session, left);
    }
  }
  // What a page gives to be dragged is held back from the computer's own drag, and dropped by us.
  async drag(place: Place, from: Point, to: Point) {
    const held = { button: "left", buttons: 1 };
    let data: object | undefined;
    const taken = (by: chrome.debugger.DebuggerSession, method: string, params?: any) => {
      if (by.tabId === this.tab && method === "Input.dragIntercepted") data = params.data;
    };
    chrome.debugger.onEvent.addListener(taken);
    await this.send("Input.setInterceptDrags", { enabled: true }, place.session);
    try {
      const a = this.on(place, from), b = this.on(place, to);
      await this.mouse("mousePressed", a, place.session, { ...held, clickCount: 1 });
      const part = (n: number) => ({ x: a.x + (b.x - a.x) * n, y: a.y + (b.y - a.y) * n });
      for (const n of [.05, .25, .5, .75, 1]) {
        if (data) break;
        await Promise.race([this.mouse("mouseMoved", part(n), place.session, held), pause(FRAME)]);
        await pause(20);
      }
      if (data) for (const type of ["dragEnter", "dragOver", "drop"]) await this.input("Input.dispatchDragEvent", { type, ...b, data }, place.session);
      await this.mouse("mouseReleased", b, place.session, { button: "left", clickCount: 1 });
    } finally {
      chrome.debugger.onEvent.removeListener(taken);
      await this.send("Input.setInterceptDrags", { enabled: false }, place.session).catch(() => {});
    }
  }
  async key(chord: string, session: chrome.debugger.DebuggerSession) {
    const parts = chord.split("+");
    const key = chord === "+" ? "+" : parts.pop()!;
    const bits = chord === "+" ? 0 : parts.reduce((n, m) => n | modifiers[m], 0);
    const [code, text] = keys[key] || [/[a-z0-9]/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0, key];
    const says = { key: key === "Space" ? " " : key, code: keys[key] ? key : /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : /^\d$/.test(key) ? "Digit" + key : "", windowsVirtualKeyCode: code, modifiers: bits };
    const types = text && !(bits & ~modifiers.Shift);
    // A Mac takes select all from its menu, not from the key.
    const commands = !types && /^a$/i.test(key) ? { commands: ["selectAll"] } : {};
    await this.input("Input.dispatchKeyEvent", { type: types ? "keyDown" : "rawKeyDown", ...says, ...commands, ...(types && { text }) }, session);
    if (!this.dialog) await this.input("Input.dispatchKeyEvent", { type: "keyUp", ...says }, session);
  }
  // At once, as pasted.
  insert(text: string, session: chrome.debugger.DebuggerSession) {
    return this.input("Input.insertText", { text }, session);
  }
  async answer(accept: boolean, text?: string) {
    const { dialog } = this;
    if (!dialog) throw new Error("The page shows no dialog.");
    this.dialog = undefined;
    await this.send("Page.handleJavaScriptDialog", { accept, ...(text !== undefined && { promptText: text }) }, dialog.by);
  }
  // Has Chrome draw the page as it is now. Nothing when it doesn't.
  async draw(format: "png" | "jpeg" = "jpeg"): Promise<{ data: string } | void> {
    const shot = this.send("Page.captureScreenshot", { format, ...(format === "jpeg" && { quality: 1, optimizeForSpeed: true }) });
    shot.catch(() => {});
    return Promise.race([shot, pause(SHOT)]);
  }
  // A PNG, in base64.
  async screenshot(): Promise<string> {
    if (this.dialog) throw new Error(this.said());
    const r = await this.draw("png");
    if (!r) throw new Error("No screenshot: Chrome isn't drawing. The computer's screen is asleep or locked.");
    return r.data;
  }
}
