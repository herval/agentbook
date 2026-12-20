import { onPage } from "./page.ts";
import type { PageOp, Target } from "./page.ts";
import { hostAccess, pause } from "./connection.ts";

// Only HTTP(S) top-level pages. The Agentbook tab is a control surface and
// must remain outside the agent's reach, even if dragged into the group.
export function site(url: string | undefined, book: string) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.origin === book) return null;
    if (u.hostname === "chromewebstore.google.com" || (u.hostname === "chrome.google.com" && u.pathname.startsWith("/webstore"))) return null;
    if (["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && ["4310", "4320"].includes(u.port)) return null;
    return u;
  } catch {
    return null;
  }
}

export const ungrouped = -1;
export const needsCopy = (t: chrome.tabs.Tab) => t.pinned || t.groupId !== ungrouped;
export function available(t: chrome.tabs.Tab, book: string) {
  return !t.incognito && !!t.id && !!site(t.url, book);
}
export const tabName = (t: chrome.tabs.Tab) => t.title || new URL(t.url!).hostname;
const changed = "Tab moved or changed. Read the tab again.";
export interface Snapshot {
  tab: number;
  url: string;
  title: string;
  document?: string;
  version: number;
}

export class SharedTabs {
  windowId: number;
  book: string;
  group = ungrouped;
  // Suggest the active page only until the first explicit sharing choice.
  suggestActive = true;
  scope = crypto.randomUUID();
  selected?: { tab: Snapshot; target: Target };
  private allowed = new Map<number, string>();
  private versions = new Map<number, number>();
  private documents = new Map<number, Snapshot>();
  private storageKey?: string;
  private picking?: Snapshot;
  private closed = false;

  constructor(windowId: number, book: string) {
    this.windowId = windowId;
    this.book = book;
  }

  async bind(user: string, post: string) {
    this.suggestActive = false;
    this.storageKey = ["group", this.book, user, this.windowId, post].join("/");
    const group = (await chrome.storage.session.get(this.storageKey))[this.storageKey];
    if (this.group === ungrouped && typeof group === "number") {
      const g = await chrome.tabGroups.get(group).catch(() => null);
      if (g?.windowId === this.windowId) this.group = group;
    }
    await this.save();
  }

  private async save() {
    if (!this.storageKey) return;
    if (this.group === ungrouped) await chrome.storage.session.remove(this.storageKey);
    else await chrome.storage.session.set({ [this.storageKey]: this.group });
  }

  member(t: chrome.tabs.Tab) {
    return this.group !== ungrouped && t.windowId === this.windowId && t.groupId === this.group && !t.pinned && available(t, this.book);
  }

  async list() {
    if (this.closed || this.group === ungrouped) return [];
    const tabs = await chrome.tabs.query({ windowId: this.windowId, groupId: this.group });
    return tabs.filter((t) => this.member(t));
  }

  // Membership always comes from Chrome. Navigation or removal invalidates
  // approvals and saved element handles, including a reload at the same URL.
  change(id: number, left = false) {
    this.versions.set(id, (this.versions.get(id) || 0) + 1);
    if (this.selected?.tab.tab === id) this.selected = undefined;
    if (this.picking?.tab === id) void this.cancel();
    if (left) this.allowed.delete(id);
    this.forget(id);
  }

  removed(group: number) {
    if (group !== this.group) return;
    this.group = ungrouped;
    this.allowed.clear();
    for (const id of this.documents.keys()) this.change(id, true);
    void this.save();
  }

  async add(t: chrome.tabs.Tab, permit = true) {
    const current = await chrome.tabs.get(t.id!);
    if (this.closed || current.pinned || !available(current, this.book) || current.windowId !== this.windowId || current.url !== t.url) throw new Error(changed);
    if (!this.member(current)) {
      if (current.groupId !== ungrouped) throw new Error("Remove the tab from the other group first.");
      if (this.group === ungrouped) {
        this.group = await chrome.tabs.group({ tabIds: [t.id!], createProperties: { windowId: this.windowId } });
        this.suggestActive = false;
        await chrome.tabGroups.update(this.group, { title: "Agentbook", color: "yellow" });
        await this.save();
      } else {
        await chrome.tabs.group({ tabIds: [t.id!], groupId: this.group });
      }
    }
    if (permit) this.allowed.set(t.id!, new URL(t.url!).origin);
  }

  // An explicit choice in the panel. Never move a pin or a tab already in
  // someone else's group, and don't transfer a tab's history or form state.
  async shareCopy(t: chrome.tabs.Tab) {
    const current = await chrome.tabs.get(t.id!);
    if (current.windowId !== this.windowId || current.pendingUrl || !current.url || t.url !== current.url) throw new Error(changed);
    const id = await this.open(current.url, () => !this.closed);
    await this.focus(id);
  }

  async remove(id: number) {
    this.suggestActive = false;
    if (!this.member(await chrome.tabs.get(id))) return;
    this.change(id, true);
    await chrome.tabs.ungroup(id);
    if (!(await this.list()).length) this.removed(this.group);
  }

  async focus(id: number) {
    const t = await chrome.tabs.get(id);
    if (!this.member(t)) throw new Error(changed);
    await chrome.tabs.update(id, { active: true });
  }

  async snapshot(id: number): Promise<Snapshot> {
    let t = (await this.list()).find((t) => t.id === id);
    if (!t) throw new Error("Tab outside the shared group.");
    for (let i = 0; i < 60 && (t.status === "loading" || t.pendingUrl); i++) {
      await pause(100);
      t = await chrome.tabs.get(id);
    }
    if (this.closed || !this.member(t) || t.status === "loading" || t.pendingUrl || t.discarded) throw new Error(changed);
    return { tab: id, url: t.url!, title: tabName(t).slice(0, 120), version: this.versions.get(id) || 0 };
  }

  async current(s: Snapshot) {
    const t = await chrome.tabs.get(s.tab).catch(() => null);
    return !!t && !this.closed && this.member(t) && t.url === s.url && !t.pendingUrl
      && t.status !== "loading" && !t.discarded && (this.versions.get(s.tab) || 0) === s.version;
  }

  async assert(s: Snapshot) {
    if (!await this.current(s)) throw new Error(changed);
  }

  trusted(s: Snapshot) {
    return this.allowed.get(s.tab) === new URL(s.url).origin;
  }
  async permit(s: Snapshot) {
    await this.assert(s);
    this.allowed.set(s.tab, new URL(s.url).origin);
  }

  async describe() {
    const tabs = await this.list();
    const list = await Promise.all(tabs.map(async (t) => {
      const u = new URL(t.url!);
      const allowed = this.allowed.get(t.id!) === u.origin && await chrome.permissions.contains(hostAccess(t.url!));
      const point = this.selected;
      const selected = point?.tab.tab === t.id && point?.tab.url === t.url ? point.target : undefined;
      // Dragging in or following a cross-site redirect doesn't silently send
      // the new page's title, path, query string, or text to an agent.
      return { tab: t.id, active: t.active, site: u.origin, ...(allowed ? {
        title: tabName(t).replace(/[\w-]{32,}/g, "[redacted]").slice(0, 180),
        url: (u.origin + u.pathname).replace(/[\w-]{32,}/g, "[redacted]").slice(0, 500),
        selected,
      } : { needsAccess: true }) };
    }));
    const current = await this.list();
    return list.filter((entry, i) => current.some((t) => t.id === entry.tab && t.url === tabs[i].url));
  }

  async open(url: string, active: () => boolean) {
    const u = site(url, this.book);
    if (this.closed || !u || !active()) throw new Error("Chrome can't share the URL.");
    const tab = await chrome.tabs.create({ url, windowId: this.windowId, active: false });
    // Chrome can briefly report about:blank, or finish a redirect before
    // grouping. A different site has to be granted separately.
    let current = await chrome.tabs.get(tab.id!);
    for (let i = 0; i < 60 && (!current.url || current.url === "about:blank"); i++) {
      await pause(100);
      current = await chrome.tabs.get(tab.id!);
    }
    if (!active()) throw new Error("Chrome stopped.");
    await this.add(current, new URL(current.url!).origin === u.origin);
    return tab.id!;
  }

  async page(s: Snapshot, op: Omit<PageOp, "url" | "scope">) {
    await this.assert(s);
    if (!this.trusted(s)) throw new Error("Share the site first.");
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: s.tab, ...(s.document ? { documentIds: [s.document] } : {}) },
      world: "ISOLATED", func: onPage, args: [{ ...op, url: s.url, scope: this.scope }],
    });
    if (!frame?.documentId || !frame.result || (s.document && s.document !== frame.documentId)) throw new Error(changed);
    if (frame.result.error) throw new Error(frame.result.error);
    s.document = frame.documentId;
    this.documents.set(s.tab, s);
    return frame.result;
  }

  async point(id: number) {
    const tab = await this.snapshot(id);
    await this.permit(tab);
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
      target: { tabId: s.tab, ...(s.document ? { documentIds: [s.document] } : {}) },
      world: "ISOLATED", func: onPage, args: [{ op, url: s.url, scope: this.scope }],
    }).catch(() => {});
  }
  async cancel() {
    if (this.picking) await this.clean(this.picking, "cancel");
  }
  private forget(id: number) {
    const doc = this.documents.get(id);
    this.documents.delete(id);
    if (doc) void this.clean(doc, "clear");
  }

  stop(keepGrants = false) {
    void this.cancel();
    for (const id of this.documents.keys()) this.forget(id);
    this.selected = undefined;
    if (!keepGrants) this.allowed.clear();
    this.scope = crypto.randomUUID();
  }

  dispose() {
    this.closed = true;
    this.stop();
  }
}
