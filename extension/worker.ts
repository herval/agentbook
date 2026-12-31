import { listen, runMinutes } from "./actions.ts";
import { profileFrom } from "./account.ts";
import { Book, hostAccess } from "./connection.ts";
import { dropThread, fromPanel, panelOf } from "./home.ts";
import { watchNeeds } from "./needs.ts";
import type { RunMessage, RunStatus, StartRun } from "./run.ts";
import { Tabs } from "./tabs.ts";
import { watchThread } from "./watch.ts";
import { watchWork } from "./work.ts";

void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
// No panel for the whole window: a tab gets one with its first click, so that each tab has a thread of its own. From
// then on Chrome opens and closes that tab's by itself, and this isn't called. Opening needs the click: nothing here
// can wait for anything first.
chrome.action.onClicked.addListener(({ id }) => {
  if (!id) return;
  chrome.sidePanel.setOptions({ tabId: id, path: panelOf(id), enabled: true }).catch(() => {});
  chrome.sidePanel.open({ tabId: id }).catch(() => {});
});

// A run lives in this worker only. No start message, grant, prompt or
// screenshot is persisted or replayed if Chrome restarts the worker.
interface Job {
  profile: string;
  // The title of the tab the run was started on.
  title: string;
  state: RunStatus;
  tabs: Tabs;
  stop: (stopAgent?: boolean, error?: string) => void;
}
const runs = new Map<number, Job>();
// What nobody can see, each by its tab's title, as another tab is in front: the panels with an approval, and approvals
// expire; and what waits on a web page.
const waiting = new Map<chrome.runtime.Port, string>();
let unseen: string[] = [];
const badge = () => {
  const asks = [...waiting.values(), ...unseen];
  const [run] = runs.values();
  void chrome.action.setBadgeText({ text: asks.length ? String(asks.length) : run ? "ON" : "" });
  void chrome.action.setTitle({ title: asks.length ? `“${asks[0]}” needs you` : run ? `Unattended browsing from “${run.title}”` : "Open Agentbook" });
};
watchNeeds((titles) => {
  unseen = titles;
  badge();
});
watchWork((post) => [...runs.values()].some(({ state }) => state.active && (!state.post || state.post === post)));
chrome.runtime.onConnect.addListener(port => {
  if (!port.sender || !fromPanel(port.sender)) return;
  waiting.set(port, port.name);
  badge();
  port.onDisconnect.addListener(() => {
    waiting.delete(port);
    badge();
  });
});

function begin(input: StartRun) {
  const { tab, windowId, agent, account, books, scope, text } = input;
  const { user, origin } = account;
  if (runs.has(tab)) throw new Error("An unattended run is active.");
  if (!user || !text.trim() || !scope.pages.length) throw new Error("Choose a tab and enter a message.");
  const book = new Book(account, windowId);
  const tabs = new Tabs(windowId, books, tab);
  const state: RunStatus = {
    id: crypto.randomUUID(), tab, windowId, origin, user, agent, active: true,
    until: Date.now() + runMinutes * 60_000, events: [],
  };
  const active = () => state.active && Date.now() < state.until;
  const publish = () => void chrome.runtime.sendMessage({ runStatus: state }).catch(() => {});
  let release: (() => void) | undefined;
  let unwatch: (() => void) | undefined;
  let ready = false;
  // Stop, pressed while the hub hasn't said yet which thread this is: the message is on its way, so the agent is
  // stopped once it has.
  let halted = false;
  const stopThread = (post: string) => book.stop(post).catch(late);
  // What went wrong after the run was over, unless the tab has another by now.
  function late(e: Error) {
    if (runs.has(tab)) return;
    state.error = e.message;
    publish();
  }
  const stop = (stopAgent = false, error?: string) => {
    if (!state.active) return;
    state.active = false;
    state.error = error;
    runs.delete(tab);
    clearTimeout(timer);
    unobserve();
    unwatch?.();
    release?.();
    tabs.dispose();
    badge();
    publish();
    if (stopAgent && state.post) void stopThread(state.post);
    else halted = stopAgent;
  };
  const fail = (e: Error) => stop(false, e.message);
  const timer = setTimeout(() => stop(false, "Unattended access expired."), runMinutes * 60_000);
  const unobserve = tabs.observe(() => {
    if (ready && active()) void tabs.list().then(list => {
      if (!list.length) stop(false, "No approved tabs left.");
    }, fail);
  });
  runs.set(tab, { profile: account.id, title: input.title, state, tabs, stop });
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
      const sent = await book.reply(post, text, input.files);
      if (halted) return stopThread(post);
      if (sent.queued && sent.offline) throw new Error("Message queued. Agent offline.");
    } else {
      if (!active()) return;
      const lid = await book.start(agent, text, input.how, input.files);
      post = await book.waitForThread(lid, () => active() || halted);
      if (halted) return stopThread(post);
    }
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
  void start().catch(e => halted ? late(e) : fail(e));
  return state;
}

chrome.runtime.onMessage.addListener((message: RunMessage & { stop?: string; pause?: number }, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.stop && sender.tab) {
    for (const job of runs.values()) if (job.tabs.scope === message.stop && job.tabs.usable(sender.tab)) job.stop(true);
    return;
  }
  if (!fromPanel(sender) || !message) return;
  if (message.pause) {
    setTimeout(reply, message.pause);
    return true;
  }
  const job = runs.get(message.tab);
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
  if (command === "stop-unattended" && tab) {
    for (const job of runs.values()) if (job.state.windowId === tab.windowId) job.stop(true);
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.connection) return;
  for (const job of runs.values()) if (profileFrom(changes.connection.newValue)?.id !== job.profile) job.stop(false, "Browser disconnected.");
});
chrome.tabs.onRemoved.addListener(id => {
  runs.get(id)?.stop();
  void dropThread(id);
});
chrome.permissions.onRemoved.addListener(() => {
  for (const job of runs.values()) {
    const { state, tabs } = job;
    void tabs.list().then(async list => {
      const allowed = await Promise.all([state.origin, ...list.map(t => t.url!)].map(url => chrome.permissions.contains(hostAccess(url))));
      if (allowed.includes(false)) job.stop(false, "Site access removed.");
    }).catch(() => job.stop());
  }
});
