import type { GroupChange, GroupColor, Screenshot } from "../plugin/shared/browser.ts";
import { graveWords, onPage } from "./page.ts";
import type { PageOp, Target } from "./page.ts";
import { hostAccess, pause } from "./connection.ts";

// Agentbook's own page, at any address of the hub's or on this machine.
const isBook = (u: URL, books: string[]) => books.includes(u.origin) || (["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && ["4310", "4320"].includes(u.port));

// Only HTTP(S) top-level pages. The Agentbook tab is a control surface and
// stays outside the agent's reach.
export function site(url: string | undefined, books: string[]) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || isBook(u, books)) return null;
    if (u.hostname === "chromewebstore.google.com" || (u.hostname === "chrome.google.com" && u.pathname.startsWith("/webstore"))) return null;
    return u;
  } catch {
    return null;
  }
}

export const ungrouped = -1;
export function available(t: chrome.tabs.Tab, books: string[]) {
  return !t.incognito && !!t.id && !!site(t.url, books);
}
export const tabName = (t: chrome.tabs.Tab) => t.title || new URL(t.url!).hostname;
const changed = "Tab moved or changed. Read the tab again.";
export interface Embedded {
  // Only the per-turn ref is sent to the model. Keep Chrome IDs local.
  ref: string;
  id: string;
  number: number;
  url: string;
  parent?: string;
}
export interface Snapshot {
  tab: number;
  url: string;
  title: string;
  document: string;
  version: number;
  frame?: Embedded;
}
export interface RunScope {
  pages: Snapshot[];
  scope: Tabs["scope"];
  selected?: Tabs["selected"];
  attachment?: Tabs["attachment"];
}

export const pageUrl = (s: Snapshot) => s.frame?.url || s.url;
export const documentOf = (s: Snapshot) => s.frame?.id || s.document;
export const targetOf = (s: Snapshot) => ({ tabId: s.tab, documentIds: [documentOf(s)] });

const live = (doc: chrome.webNavigation.GetFrameResultDetails | null, url: string) =>
  doc && doc.documentLifecycle === "active" && !doc.errorOccurred && doc.url === url;
const frameChanged = "Frame changed. List frames again.";
export const siteAccess = (url: string) => chrome.permissions.contains(hostAccess(url));

// Every web tab in one window. Attended, any of them, as needed. Unattended,
// only the tabs confirmed for the run, on their sites, and links it opens.
export class Tabs {
  windowId: number;
  // Where the hub's page is, and the person's other hubs' pages (BrowserHome's `books`): none of the agent's.
  books: string[];
  // The panel's own tab: the one the person means, whichever is in front by the time the agent asks.
  home: number;
  scope = crypto.randomUUID();
  selected?: { tab: Snapshot; target: Target };
  attachment?: { tab: Snapshot; image: Screenshot };
  private allowed = new Map<number, string>();
  private versions = new Map<number, number>();
  protected documents = new Map<string, Snapshot>();
  private embeds = new Map<string, Snapshot>();
  private until = 0;
  private picking?: Snapshot;
  private closed = false;

  constructor(windowId: number, books: string[], home: number) {
    this.windowId = windowId;
    this.books = books;
    this.home = home;
  }

  async handoff(tabs: chrome.tabs.Tab[], docs: string[]): Promise<RunScope> {
    const pages = await Promise.all(tabs.map(async (t, i) => {
      const s = await this.snapshot(t.id!);
      if (t.url !== s.url || docs[i] !== s.document) throw new Error(changed);
      return s;
    }));
    const { selected, attachment, scope } = this;
    if (selected) await this.assert(selected.tab);
    if (attachment) await this.assert(attachment.tab);
    // Transfer the picked node's isolated-world scope to the worker. Closing
    // the panel must not clear the running task's refs.
    if (selected) this.documents.delete(documentOf(selected.tab));
    this.stop();
    return { pages, scope, selected, attachment };
  }

  // Only the original tab IDs and origins (plus approved link opens) are
  // usable during an unattended run, even if the window gains other tabs.
  async limit({ pages, scope, selected, attachment }: RunScope, until: number) {
    if (!pages.length || until <= Date.now()) throw new Error(changed);
    this.until = until;
    this.scope = scope;
    for (const s of pages) {
      s.version = 0;
      if (!site(s.url, this.books) || s.frame || !await siteAccess(s.url)) throw new Error(changed);
      this.allowed.set(s.tab, new URL(s.url).origin);
      await this.assert(s);
    }
    if (attachment) {
      attachment.tab.version = 0;
      await this.assert(attachment.tab);
      this.attachment = attachment;
    }
    if (selected) {
      const s = selected.tab;
      s.version = 0;
      if (s.frame) {
        await this.frames(await this.snapshot(s.tab));
        const current = this.embeds.get(s.frame.id);
        if (!current?.frame || current.frame.url !== s.frame.url || !await siteAccess(s.frame.url)) throw new Error(frameChanged);
        s.frame = current.frame;
      }
      await this.assert(s);
      this.selected = selected;
      this.documents.set(documentOf(s), s);
    }
  }

  // Whether the tab is one of those this is about, wherever it goes: here, the window's.
  protected holds(t: chrome.tabs.Tab) {
    return t.windowId === this.windowId;
  }
  protected all() {
    return chrome.tabs.query({ windowId: this.windowId });
  }
  usable(t: chrome.tabs.Tab) {
    return this.holds(t) && available(t, this.books)
      && (!this.until || (Date.now() < this.until && this.allowed.get(t.id!) === new URL(t.url!).origin));
  }

  observe(refresh: () => void) {
    const updated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (id, change, t) => {
      if (!this.holds(t)) return;
      const leftSite = !!this.until && !!change.url && this.allowed.has(id) && site(change.url, this.books)?.origin !== this.allowed.get(id);
      if (change.url || change.status === "loading") this.change(id, leftSite);
      refresh();
    };
    const removed = (id: number) => {
      this.change(id, true);
      refresh();
    };
    const subframe = ({ tabId, frameId }: { tabId: number; frameId: number }) => {
      if (!frameId) return;
      for (const s of this.embeds.values()) {
        if (s.tab === tabId && s.frame?.number === frameId) {
          this.forgetFrame(s);
          refresh();
        }
      }
    };
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    chrome.tabs.onDetached.addListener(removed);
    chrome.webNavigation.onCommitted.addListener(subframe);
    chrome.webNavigation.onHistoryStateUpdated.addListener(subframe);
    chrome.webNavigation.onReferenceFragmentUpdated.addListener(subframe);
    return () => {
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      chrome.tabs.onDetached.removeListener(removed);
      chrome.webNavigation.onCommitted.removeListener(subframe);
      chrome.webNavigation.onHistoryStateUpdated.removeListener(subframe);
      chrome.webNavigation.onReferenceFragmentUpdated.removeListener(subframe);
    };
  }

  async list() {
    if (this.closed) return [];
    const tabs = await this.all();
    return tabs.filter((t) => this.usable(t));
  }

  // Tabs always come from Chrome. Navigation or removal invalidates
  // approvals and saved element handles, including a reload at the same URL.
  change(id: number, left = false) {
    this.versions.set(id, (this.versions.get(id) || 0) + 1);
    if (this.attachment?.tab.tab === id) this.attachment = undefined;
    if (this.selected?.tab.tab === id) this.selected = undefined;
    if (this.picking?.tab === id) void this.cancel();
    if (left) this.allowed.delete(id);
    for (const s of this.embeds.values()) if (s.tab === id) this.forgetFrame(s);
    for (const s of this.documents.values()) if (s.tab === id) this.forget(s);
  }

  async focus(id: number) {
    const t = await chrome.tabs.get(id);
    if (!this.usable(t)) throw new Error(changed);
    await chrome.tabs.update(id, { active: true });
  }

  // The tabs a group, ungroup or close names, as Chrome has them now.
  async pick(ids: number[]) {
    const all = await this.list();
    return ids.map((id) => {
      const t = all.find((t) => t.id === id);
      if (!t) throw new Error("No tab " + id + " in the window. List tabs again.");
      return t;
    });
  }

  async group(ids: number[], to: number | undefined, change: GroupChange) {
    const picked = await this.pick(ids);
    if (to !== undefined) {
      const g = await Promise.resolve().then(() => chrome.tabGroups.get(to)).catch(() => null);
      if (g?.windowId !== this.windowId || (this.until && !(await this.list()).some((t) => t.groupId === to))) throw new Error("No group " + to + " in the window. List tabs again.");
    }
    if (!picked.length && to === undefined) throw new Error("Name tabs or a group.");
    const tabIds = ids as [number, ...number[]];
    const group: number = picked.length ? await chrome.tabs.group({ tabIds, ...(to === undefined ? { createProperties: { windowId: this.windowId } } : { groupId: to }) }) : to!;
    if (Object.keys(change).length) await chrome.tabGroups.update(group, change);
    return group;
  }

  async ungroup(ids: number[]) {
    await this.pick(ids);
    await chrome.tabs.ungroup(ids as [number, ...number[]]);
  }

  async close(ids: number[]) {
    await this.pick(ids);
    for (const id of ids) this.change(id, true);
    await chrome.tabs.remove(ids);
  }

  async snapshot(id: number, frame?: string): Promise<Snapshot> {
    let t = (await this.list()).find((t) => t.id === id);
    if (!t) throw new Error("No tab " + id + " in the window. List tabs again.");
    for (let i = 0; i < 60 && (t.status === "loading" || t.pendingUrl); i++) {
      await pause(100);
      t = await chrome.tabs.get(id);
    }
    if (this.closed || !this.usable(t) || t.status === "loading" || t.pendingUrl || t.discarded) throw new Error(changed);
    if (frame !== undefined) {
      const found = [...this.embeds.values()].find(s => s.frame?.ref === frame);
      if (!found || found.tab !== id || !await this.current(found)) throw new Error(frameChanged);
      return found;
    }
    const root = await chrome.webNavigation.getFrame({ tabId: id, frameId: 0 });
    if (!live(root, t.url!) || !root?.documentId) throw new Error(changed);
    return { tab: id, url: t.url!, title: tabName(t).slice(0, 120), version: this.versions.get(id) || 0, document: root.documentId };
  }

  async frames(s: Snapshot) {
    if (s.frame) throw new Error(frameChanged);
    const all = await chrome.webNavigation.getAllFrames({ tabId: s.tab });
    await this.assert(s);
    const children = new Map<string, Embedded>();
    // Resolve from the root down. Exclude prerendered, fenced, opaque and
    // non-web documents and any descendant of an excluded document.
    const pending = (all || []).filter(f => f.frameType === "sub_frame" && live(f, f.url) && site(f.url, this.books));
    for (let i = 0; i < 16 && children.size < 100; i++) {
      const before = children.size;
      for (const f of pending) {
        if (children.size >= 100) break;
        const parent = f.parentDocumentId;
        if (!parent || children.has(f.documentId) || (parent !== s.document && !children.has(parent))) continue;
        const seen = this.embeds.get(f.documentId)?.frame;
        const ref = seen?.url === f.url ? seen.ref : crypto.randomUUID();
        children.set(f.documentId, { id: f.documentId, ref, number: f.frameId, url: f.url, parent: children.get(parent)?.ref });
      }
      if (before === children.size) break;
    }
    for (const prev of this.embeds.values()) {
      if (prev.tab === s.tab && children.get(prev.frame!.id)?.url !== prev.frame!.url) this.forgetFrame(prev);
    }
    return [...children.values()].map(frame => {
      this.embeds.set(frame.id, { ...s, frame });
      return { frame: frame.ref, parent: frame.parent, site: new URL(frame.url).origin };
    });
  }

  async current(s: Snapshot) {
    const [t, root, child] = await Promise.all([
      chrome.tabs.get(s.tab).catch(() => null),
      chrome.webNavigation.getFrame({ tabId: s.tab, frameId: 0, documentId: s.document }).catch(() => null),
      s.frame && chrome.webNavigation.getFrame({ tabId: s.tab, frameId: s.frame.number, documentId: s.frame.id }).catch(() => null),
    ]);
    if (s.frame && (!this.embeds.has(s.frame.id) || !live(child, s.frame.url) || child?.documentId !== s.frame.id)) return false;
    return !!t && !this.closed && this.usable(t) && t.url === s.url && !t.pendingUrl && live(root, s.url) && root?.documentId === s.document
      && t.status !== "loading" && !t.discarded && (this.versions.get(s.tab) || 0) === s.version;
  }

  async assert(s: Snapshot) {
    if (!await this.current(s)) throw new Error(changed);
  }

  // Titles and paths only: no query string, fragment or long token.
  async describe() {
    const tabs = await this.list();
    const list = await Promise.all(tabs.map(async (t) => {
      const u = new URL(t.url!);
      const point = this.selected;
      const selected = point?.tab.tab === t.id && await this.current(point.tab)
        ? { ...point.target, ...(point.tab.frame && { frame: point.tab.frame.ref }) } : undefined;
      return {
        tab: t.id, active: t.id === this.home, ...(t.pinned && { pinned: true }), ...(t.groupId !== ungrouped && { group: t.groupId }),
        site: u.origin,
        title: tabName(t).replace(/[\w-]{32,}/g, "[redacted]").slice(0, 180),
        url: (u.origin + u.pathname).replace(/[\w-]{32,}/g, "[redacted]").slice(0, 500),
        selected,
        ...(this.attachment?.tab.tab === t.id && await this.current(this.attachment.tab) && { screenshotReady: true }),
        ...(!await siteAccess(t.url!) && { needsAccess: true }),
      };
    }));
    const current = await this.list();
    const live = list.filter((entry, i) => current.some((t) => t.id === entry.tab && t.url === tabs[i].url));
    const ids = new Set(live.map((t) => t.group).filter((g) => g !== undefined));
    const groups = (await chrome.tabGroups.query({ windowId: this.windowId })).filter((g) => ids.has(g.id))
      .map((g) => ({ group: g.id, title: g.title || "", color: g.color, ...(g.collapsed && { collapsed: true }) }));
    return { tabs: live, groups };
  }

  async open(url: string, active: () => boolean) {
    const u = site(url, this.books);
    if (this.closed || !u || !active()) throw new Error("Chrome can't open the URL.");
    const tab = await chrome.tabs.create({ url, windowId: this.windowId, active: false });
    // Chrome can briefly report about:blank, or finish a redirect before
    // grouping. A different site has to be granted separately.
    let current = await chrome.tabs.get(tab.id!);
    for (let i = 0; i < 60 && (!current.url || current.url === "about:blank"); i++) {
      await pause(100);
      current = await chrome.tabs.get(tab.id!);
    }
    if (!active()) throw new Error("Chrome stopped.");
    const sameSite = new URL(current.url!).origin === u.origin;
    if (this.until && !sameSite) throw new Error("Redirect outside the approved site.");
    if (this.until) this.allowed.set(tab.id!, u.origin);
    return tab.id!;
  }

  async page(s: Snapshot, op: Omit<PageOp, "url" | "scope" | "embedded" | "until">) {
    await this.assert(s);
    if (!await siteAccess(pageUrl(s))) throw new Error("No access to " + new URL(pageUrl(s)).host + ".");
    const [frame] = await chrome.scripting.executeScript({
      target: targetOf(s), world: "ISOLATED", func: onPage,
      args: [{ ...op, url: pageUrl(s), scope: this.scope, embedded: !!s.frame, until: this.until, words: graveWords }],
    });
    if (!frame?.result || frame.documentId !== documentOf(s) || frame.frameId !== (s.frame?.number || 0)) throw new Error(changed);
    if (frame.result.error) throw new Error(frame.result.error);
    this.documents.set(frame.documentId, s);
    return frame.result;
  }

  async point(id: number, frame?: string) {
    const tab = await this.snapshot(id, frame);
    this.picking = tab;
    try {
      const result = await this.page(tab, { op: "pick" });
      await this.assert(tab);
      if (result.target) this.selected = { tab, target: result.target };
    } finally {
      this.picking = undefined;
    }
  }

  private async clean(s: Snapshot, op: "cancel" | "clear") {
    await chrome.scripting.executeScript({
      target: targetOf(s), world: "ISOLATED", func: onPage, args: [{ op, url: pageUrl(s), scope: this.scope }],
    }).catch(() => {});
  }
  async cancel() {
    if (this.picking) await this.clean(this.picking, "cancel");
  }
  private forget(s: Snapshot) {
    if (this.documents.delete(documentOf(s))) void this.clean(s, "clear");
  }

  private forgetFrame(s: Snapshot) {
    const id = s.frame!.id;
    if (this.selected?.tab.frame?.id === id) this.selected = undefined;
    if (this.picking?.frame?.id === id) void this.cancel();
    this.embeds.delete(id);
    this.forget(s);
  }

  stop() {
    void this.cancel();
    for (const s of this.documents.values()) this.forget(s);
    this.embeds.clear();
    this.selected = undefined;
    this.attachment = undefined;
    this.allowed.clear();
    this.scope = crypto.randomUUID();
  }

  dispose() {
    this.closed = true;
    this.stop();
  }
}

// The tabs a thread opened with no panel (work.ts), in a tab group with the agent's name, in whichever window the person
// has them. None of the person's own is ever one, also when they put it in that group. Kept until Chrome closes, as
// Chrome stops the worker now and then.
const most = 20;
// Under which the tabs of a thread are kept: with the connection, as another account's thread has none of them.
export const ownKey = (profile: string, post = "") => "own:" + profile + ":" + post;
interface Own { tabs: number[]; group?: number }
export class OwnTabs extends Tabs {
  readonly key: string;
  readonly name: string;
  private own = new Set<number>();
  private group_?: number;

  private constructor(key: string, name: string, books: string[]) {
    super(chrome.windows.WINDOW_ID_NONE, books, 0);
    this.key = key;
    this.name = name;
  }
  static async of(key: string, name: string, books: string[]) {
    const t = new OwnTabs(key, name, books);
    const kept = (await chrome.storage.session.get<Record<string, Own>>(key))[key];
    t.own = new Set(kept?.tabs);
    t.group_ = kept?.group;
    return t;
  }
  private keep() {
    return chrome.storage.session.set({ [this.key]: { tabs: [...this.own], group: this.group_ } satisfies Own });
  }
  protected holds(t: chrome.tabs.Tab) {
    return this.own.has(t.id!);
  }
  protected all() {
    return chrome.tabs.query({});
  }
  get ids() {
    return [...this.own];
  }
  async lost(id: number) {
    if (this.own.delete(id)) await this.keep();
  }
  // One of these tabs opened another, which comes in front in Chrome as if the person had clicked: unless they're looking
  // at the tab that did, the one they had (`front`) goes back there.
  async adopt(id: number, from: number, front?: number) {
    this.own.add(id);
    await this.keep();
    if (front !== undefined && front !== from) await chrome.tabs.update(front, { active: true }).catch(() => {});
    await this.gather(id).catch(() => {});
  }
  private async gather(id: number) {
    const t = await chrome.tabs.get(id);
    const g = this.group_ === undefined ? null : await chrome.tabGroups.get(this.group_).catch(() => null);
    if (g?.windowId === t.windowId) return void await chrome.tabs.group({ tabIds: id, groupId: g.id });
    this.group_ = await chrome.tabs.group({ tabIds: id, createProperties: { windowId: t.windowId } });
    await chrome.tabGroups.update(this.group_, { title: this.name, color: "yellow" satisfies GroupColor });
    await this.keep();
  }

  async mine() {
    const { tabs } = await this.describe();
    return tabs.map(({ active: _, group: _g, ...t }) => t);
  }
  async open(url: string, active: () => boolean) {
    const u = site(url, this.books);
    if (!u || !active()) throw new Error("Chrome can't open the URL.");
    if ((await this.list()).length >= most) throw new Error("You have " + most + " tabs open. Close some first.");
    // Beside the thread's other tabs, or in the window the person used last, behind what's in front there.
    const g = this.group_ === undefined ? null : await chrome.tabGroups.get(this.group_).catch(() => null);
    const w = g || await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    const windowId = g ? g.windowId : (w as chrome.windows.Window | null)?.id;
    const t = windowId === undefined ? (await chrome.windows.create({ url: u.href, focused: false }))!.tabs![0] : await chrome.tabs.create({ url: u.href, windowId, active: false });
    this.own.add(t.id!);
    await this.keep();
    await this.gather(t.id!);
    // Chrome says about:blank until the page answers.
    for (let i = 0; i < 60 && active() && !site((await chrome.tabs.get(t.id!)).url, this.books); i++) await pause(100);
    return t.id!;
  }
}
