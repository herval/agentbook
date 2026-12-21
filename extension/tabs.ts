import type { Screenshot } from "../plugin/shared/browser.ts";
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
  group: number;
  pages: Snapshot[];
  scope: SharedTabs["scope"];
  selected?: SharedTabs["selected"];
  attachment?: SharedTabs["attachment"];
}

export const pageUrl = (s: Snapshot) => s.frame?.url || s.url;
export const documentOf = (s: Snapshot) => s.frame?.id || s.document;
export const targetOf = (s: Snapshot) => ({ tabId: s.tab, documentIds: [documentOf(s)] });

const live = (doc: chrome.webNavigation.GetFrameResultDetails | null, url: string) =>
  doc && doc.documentLifecycle === "active" && !doc.errorOccurred && doc.url === url;
const frameChanged = "Frame changed. List frames again.";

export class SharedTabs {
  windowId: number;
  book: string;
  group = ungrouped;
  // Suggest the active page only until the first explicit sharing choice.
  suggestActive = true;
  scope = crypto.randomUUID();
  selected?: { tab: Snapshot; target: Target };
  attachment?: { tab: Snapshot; image: Screenshot };
  private allowed = new Map<number, string>();
  private versions = new Map<number, number>();
  private documents = new Map<string, Snapshot>();
  private embeds = new Map<string, Snapshot>();
  private frameGrants = new Set<string>();
  private until = 0;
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

  async handoff(tabs: chrome.tabs.Tab[], docs: string[]): Promise<RunScope> {
    const pages = await Promise.all(tabs.map(async (t, i) => {
      const s = await this.snapshot(t.id!);
      if (t.url !== s.url || docs[i] !== s.document) throw new Error(changed);
      return s;
    }));
    const { selected, attachment, group, scope } = this;
    if (selected) await this.assert(selected.tab);
    if (attachment) await this.assert(attachment.tab);
    // Transfer the picked node's isolated-world scope to the worker. Closing
    // the panel must not clear the running task's refs.
    if (selected) this.documents.delete(documentOf(selected.tab));
    this.stop();
    return { group, pages, scope, selected, attachment };
  }

  // Only the original tab IDs and origins (plus approved link opens) are
  // usable during an unattended run, even if the group gains other tabs.
  async limit({ group, pages, scope, selected, attachment }: RunScope, until: number) {
    if (group < 0 || !pages.length || until <= Date.now()) throw new Error(changed);
    this.group = group;
    this.until = until;
    this.scope = scope;
    for (const s of pages) {
      s.version = 0;
      if (!site(s.url, this.book) || s.frame || !await chrome.permissions.contains(hostAccess(s.url))) throw new Error(changed);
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
        if (!current?.frame || current.frame.url !== s.frame.url || !await chrome.permissions.contains(hostAccess(s.frame.url))) throw new Error(frameChanged);
        s.frame = current.frame;
        this.frameGrants.add(s.frame.id);
      }
      await this.assert(s);
      this.selected = selected;
      this.documents.set(documentOf(s), s);
    }
  }

  member(t: chrome.tabs.Tab) {
    return this.group !== ungrouped && t.windowId === this.windowId && t.groupId === this.group && !t.pinned && available(t, this.book)
      && (!this.until || (Date.now() < this.until && this.allowed.get(t.id!) === new URL(t.url!).origin));
  }

  observe(refresh: () => void) {
    const updated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (id, change, t) => {
      if (t.windowId !== this.windowId) return;
      const moved = change.groupId !== undefined && change.groupId !== this.group;
      const leftSite = !!this.until && !!change.url && this.allowed.has(id) && site(change.url, this.book)?.origin !== this.allowed.get(id);
      if (moved || change.url || change.status === "loading") this.change(id, moved || leftSite);
      refresh();
    };
    const removed = (id: number) => {
      this.change(id, true);
      refresh();
    };
    const gone = (g: chrome.tabGroups.TabGroup) => {
      this.removed(g.id);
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
    chrome.tabGroups.onRemoved.addListener(gone);
    chrome.webNavigation.onCommitted.addListener(subframe);
    chrome.webNavigation.onHistoryStateUpdated.addListener(subframe);
    chrome.webNavigation.onReferenceFragmentUpdated.addListener(subframe);
    return () => {
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      chrome.tabs.onDetached.removeListener(removed);
      chrome.tabGroups.onRemoved.removeListener(gone);
      chrome.webNavigation.onCommitted.removeListener(subframe);
      chrome.webNavigation.onHistoryStateUpdated.removeListener(subframe);
      chrome.webNavigation.onReferenceFragmentUpdated.removeListener(subframe);
    };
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
    if (this.attachment?.tab.tab === id) this.attachment = undefined;
    if (this.selected?.tab.tab === id) this.selected = undefined;
    if (this.picking?.tab === id) void this.cancel();
    if (left) this.allowed.delete(id);
    for (const s of this.embeds.values()) if (s.tab === id) this.forgetFrame(s);
    for (const s of this.documents.values()) if (s.tab === id) this.forget(s);
  }

  removed(group: number) {
    if (group !== this.group) return;
    this.group = ungrouped;
    this.allowed.clear();
    for (const s of [...this.documents.values(), ...this.embeds.values()]) this.change(s.tab, true);
    void this.save();
  }

  async add(t: chrome.tabs.Tab, permit = true) {
    const current = await chrome.tabs.get(t.id!);
    if (this.closed || current.pinned || !available(current, this.book) || current.windowId !== this.windowId || current.url !== t.url) throw new Error(changed);
    if (!this.member(current)) {
      if (current.groupId !== ungrouped) throw new Error("Remove the tab from the other group first.");
      if (this.group === ungrouped) {
        if (this.until) throw new Error(changed);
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

  async snapshot(id: number, frame?: string): Promise<Snapshot> {
    let t = (await this.list()).find((t) => t.id === id);
    if (!t) throw new Error("Tab outside the shared group.");
    for (let i = 0; i < 60 && (t.status === "loading" || t.pendingUrl); i++) {
      await pause(100);
      t = await chrome.tabs.get(id);
    }
    if (this.closed || !this.member(t) || t.status === "loading" || t.pendingUrl || t.discarded) throw new Error(changed);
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
    const pending = (all || []).filter(f => f.frameType === "sub_frame" && live(f, f.url) && site(f.url, this.book));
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
      return { frame: frame.ref, parent: frame.parent, site: new URL(frame.url).origin, needsAccess: !this.frameGrants.has(frame.id) };
    });
  }

  async current(s: Snapshot) {
    const [t, root, child] = await Promise.all([
      chrome.tabs.get(s.tab).catch(() => null),
      chrome.webNavigation.getFrame({ tabId: s.tab, frameId: 0, documentId: s.document }).catch(() => null),
      s.frame && chrome.webNavigation.getFrame({ tabId: s.tab, frameId: s.frame.number, documentId: s.frame.id }).catch(() => null),
    ]);
    if (s.frame && (!this.embeds.has(s.frame.id) || !live(child, s.frame.url) || child?.documentId !== s.frame.id)) return false;
    return !!t && !this.closed && this.member(t) && t.url === s.url && !t.pendingUrl && live(root, s.url) && root?.documentId === s.document
      && t.status !== "loading" && !t.discarded && (this.versions.get(s.tab) || 0) === s.version;
  }

  async assert(s: Snapshot) {
    if (!await this.current(s)) throw new Error(changed);
  }

  trusted(s: Snapshot) {
    return this.allowed.get(s.tab) === new URL(s.url).origin && (!s.frame || this.frameGrants.has(s.frame.id));
  }
  async permit(s: Snapshot) {
    await this.assert(s);
    if (s.frame) {
      if (this.allowed.get(s.tab) !== new URL(s.url).origin || !await chrome.permissions.contains(hostAccess(s.url))) throw new Error("Share the top page first.");
      this.frameGrants.add(s.frame.id);
    } else this.allowed.set(s.tab, new URL(s.url).origin);
  }

  async describe() {
    const tabs = await this.list();
    const list = await Promise.all(tabs.map(async (t) => {
      const u = new URL(t.url!);
      const allowed = this.allowed.get(t.id!) === u.origin && await chrome.permissions.contains(hostAccess(t.url!));
      const point = this.selected;
      const selected = point?.tab.tab === t.id && this.trusted(point.tab) && await this.current(point.tab)
        ? { ...point.target, ...(point.tab.frame && { frame: point.tab.frame.ref }) } : undefined;
      // Dragging in or following a cross-site redirect doesn't silently send
      // the new page's title, path, query string, or text to an agent.
      return { tab: t.id, active: t.active, site: u.origin, ...(allowed ? {
        title: tabName(t).replace(/[\w-]{32,}/g, "[redacted]").slice(0, 180),
        url: (u.origin + u.pathname).replace(/[\w-]{32,}/g, "[redacted]").slice(0, 500),
        selected,
        ...(this.attachment?.tab.tab === t.id && await this.current(this.attachment.tab) && { screenshotReady: true }),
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
    const sameSite = new URL(current.url!).origin === u.origin;
    if (this.until && !sameSite) throw new Error("Redirect outside the approved site.");
    await this.add(current, sameSite);
    return tab.id!;
  }

  async page(s: Snapshot, op: Omit<PageOp, "url" | "scope" | "embedded" | "until">) {
    await this.assert(s);
    if (!this.trusted(s) || (s.frame && !await chrome.permissions.contains(hostAccess(s.url)))) throw new Error("Share the site first.");
    const [frame] = await chrome.scripting.executeScript({
      target: targetOf(s), world: "ISOLATED", func: onPage,
      args: [{ ...op, url: pageUrl(s), scope: this.scope, embedded: !!s.frame, until: this.until }],
    });
    if (!frame?.result || frame.documentId !== documentOf(s) || frame.frameId !== (s.frame?.number || 0)) throw new Error(changed);
    if (frame.result.error) throw new Error(frame.result.error);
    this.documents.set(frame.documentId, s);
    return frame.result;
  }

  async point(id: number, frame?: string) {
    const tab = await this.snapshot(id, frame);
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
    this.frameGrants.delete(id);
    this.forget(s);
  }

  stop(keepGrants = false) {
    void this.cancel();
    for (const s of this.documents.values()) this.forget(s);
    this.frameGrants.clear();
    this.embeds.clear();
    this.selected = undefined;
    this.attachment = undefined;
    if (!keepGrants) this.allowed.clear();
    this.scope = crypto.randomUUID();
  }

  dispose() {
    this.closed = true;
    this.stop();
  }
}
