import { listen, runMinutes } from "./actions.ts";
import { profileFrom } from "./account.ts";
import { Book, hostAccess } from "./connection.ts";
import type { RunMessage, RunStatus, StartRun } from "./run.ts";
import { SharedTabs } from "./tabs.ts";
import { watchThread } from "./watch.ts";

void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// A run lives in this worker only. No start message, grant, prompt or
// screenshot is persisted or replayed if Chrome restarts the worker.
interface Job {
  profile: string;
  state: RunStatus;
  tabs: SharedTabs;
  stop: (stopAgent?: boolean, error?: string) => void;
}
const runs = new Map<number, Job>();
const badge = () => {
  void chrome.action.setBadgeText({ text: runs.size ? "ON" : "" });
  void chrome.action.setTitle({ title: runs.size ? "Unattended browsing · Open to stop" : "Open Agentbook" });
};
badge();

function begin(input: StartRun) {
  const { windowId, agent, account, scope, text } = input;
  const { user, origin } = account;
  if (runs.has(windowId)) throw new Error("An unattended run is active.");
  if (!user || !text.trim() || !scope.pages.length) throw new Error("Choose a tab and enter a message.");
  const book = new Book(account, windowId);
  const tabs = new SharedTabs(windowId, origin);
  const state: RunStatus = {
    id: crypto.randomUUID(), windowId, origin, user, agent, active: true,
    until: Date.now() + runMinutes * 60_000, events: [],
  };
  const active = () => state.active && Date.now() < state.until;
  const publish = () => void chrome.runtime.sendMessage({ runStatus: state }).catch(() => {});
  let release: (() => void) | undefined;
  let unwatch: (() => void) | undefined;
  let ready = false;
  const stop = (stopAgent = false, error?: string) => {
    if (!state.active) return;
    state.active = false;
    state.error = error;
    runs.delete(windowId);
    clearTimeout(timer);
    unobserve();
    unwatch?.();
    release?.();
    tabs.dispose();
    badge();
    publish();
    if (stopAgent && state.post) void book.stop(state.post).catch(e => {
      if (!runs.has(windowId)) {
        state.error = e.message;
        publish();
      }
    });
  };
  const fail = (e: Error) => stop(false, e.message);
  const timer = setTimeout(() => stop(false, "Unattended access expired."), runMinutes * 60_000);
  const unobserve = tabs.observe(() => {
    if (ready && active()) void tabs.list().then(list => {
      if (!list.length) stop(false, "No approved tabs left.");
    }, fail);
  });
  runs.set(windowId, { profile: account.id, state, tabs, stop });
  badge();

  async function start() {
    await tabs.limit(scope, state.until);
    ready = true;
    if (!active()) return;
    const home = await book.home();
    if (!home.agents.some(a => a.id === agent && !a.offline)) throw new Error("Agent offline.");
    const prior = new Set<string>();
    let post = input.post;
    if (post) {
      const q = await book.thread(post);
      const t = q.records[q.thread];
      if (!t?.mine || t.agent !== agent || t.busy || t.effective === "working" || t.questions?.some(v => !v.answered)) throw new Error("Wait for the current turn.");
      for (const key of q.messages) prior.add(key);
      if (!active()) return;
      const sent = await book.reply(post, text);
      if (sent.queued && sent.offline) throw new Error("Message queued. Agent offline.");
    } else {
      if (!active()) return;
      const lid = await book.start(agent, text);
      post = await book.waitForThread(lid, active);
    }
    if (!active()) return;
    await tabs.bind(user, post);
    if (!active()) return;
    state.post = post;
    publish();
    let working = false;
    unwatch = watchThread(book, post, (q) => {
      if (!active()) return;
      const t = q.records[q.thread];
      const fresh = q.messages.filter(key => !prior.has(key)).map(key => q.records[key]);
      // A new message from another device must not inherit this turn's grant.
      if (fresh.filter(m => m.from === "human").length > 1) return stop(false, "Another message ended unattended access.");
      const busy = t.busy || t.effective === "working";
      if (t.failed || (!busy && (working || fresh.at(-1)?.from === "agent"))) return stop();
      if (busy) working = true;
      if (!release) release = listen({
        book, tabs, post, mode: () => "Unattended", until: state.until,
        review: review => review?.decide(false),
        log: entry => { state.events.push(entry); publish(); },
        fail,
      });
    }, fail);
  }
  void start().catch(fail);
  return state;
}

chrome.runtime.onMessage.addListener((message: RunMessage & { stop?: string }, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.stop && sender.tab) {
    const job = runs.get(sender.tab.windowId);
    if (job && job.tabs.scope === message.stop && job.tabs.member(sender.tab)) job.stop(true);
    return;
  }
  if (sender.url !== chrome.runtime.getURL("panel.html") || !message) return;
  const job = runs.get(message.windowId);
  try {
    if (message.op === "status") {
      const s = job?.state;
      if (s?.active && Date.now() >= s.until) job.stop(false, "Unattended access expired.");
      reply({ run: s?.active && s.origin === message.origin && s.user === message.user ? s : undefined });
    } else if (message.op === "run") {
      reply({ run: begin(message) });
    } else if (message.op === "stop") {
      if (job?.state.id === message.id) job.stop(true);
      reply({});
    }
  } catch (e) {
    reply({ error: e.message });
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "preview-screenshot" && tab?.id) {
    void chrome.runtime.sendMessage({ preview: tab.id }).catch(() => {});
  }
  if (command === "stop-unattended" && tab) runs.get(tab.windowId)?.stop(true);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.connection) return;
  for (const job of runs.values()) if (profileFrom(changes.connection.newValue)?.id !== job.profile) job.stop(false, "Browser disconnected.");
});
chrome.windows.onRemoved.addListener(id => runs.get(id)?.stop());
chrome.permissions.onRemoved.addListener(() => {
  for (const job of runs.values()) {
    const { state, tabs } = job;
    void tabs.list().then(async list => {
      const allowed = await Promise.all([state.origin, ...list.map(t => t.url!)].map(url => chrome.permissions.contains(hostAccess(url))));
      if (allowed.includes(false)) job.stop(false, "Site access removed.");
    }).catch(() => job.stop());
  }
});
