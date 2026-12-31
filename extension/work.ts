// Browser work for threads with no panel open. The worker hears from the hub which threads want a browser, and answers
// each over the same channel a panel has (actions.ts), until the thread asks for nothing more or a panel takes over. The
// agent works in tabs of its own: never in the person's, which are a panel's to share. The hub asks the person first, and
// says with each request what they allowed.
import { browserAction } from "../plugin/shared/browser.ts";
import type { BrowserAction, BrowserRequest, Step } from "../plugin/shared/browser.ts";
import { wholeName } from "../plugin/shared/ids.ts";
import { saved } from "./account.ts";
import { Book, BookError, pause } from "./connection.ts";
import { DebugTab, real } from "./debug.ts";
import { needFor, Needs, runSteps } from "./steps.ts";
import { OwnTabs, ownKey, site, siteAccess } from "./tabs.ts";

const ALARM = "work";
// An Agentbook from before this refuses the call: asked again after a while, in case there's a newer one.
const OLD = 10 * 60_000;
// How long a thread keeps its channel with nothing asked.
const QUIET = 10 * 60_000;
// How long an open panel has to take a thread first: the agent can ask before the panel knows the thread it started.
const PANEL = 3000;

// How long Chrome's debugger stays on a tab with nothing to do. Chrome says so on every tab meanwhile.
const HOLD = 60_000;

// `claim` comes right before anything is done, and `still` before each step after that.
interface Ask { claim: () => Promise<unknown>; still: () => Promise<unknown>; control: (tab: number) => Promise<DebugTab> }
// An action that steps do better, with a real mouse and keyboard.
function asStep(c: BrowserAction): Step | null {
  if (c.action === "click") return { do: "click", at: { ref: c.ref }, ...(c.frame && { frame: c.frame }) };
  if (c.action === "fill") return { do: "fill", at: { ref: c.ref }, text: c.text, ...(c.frame && { frame: c.frame }) };
  return c.action === "screenshot" ? { do: "screenshot" } : null;
}
const inTime = <T>(work: Promise<T>, end: number) => Promise.race([work, pause(end - Date.now()).then(() => { throw new Error("Chrome didn't answer. Try again."); })]);
// One request in the thread's own tabs.
async function act(tabs: OwnTabs, { id, command: raw, left, granted, approved }: BrowserRequest, ask: Ask): Promise<object> {
  const { claim } = ask;
  const command = browserAction(raw);
  if (!command) throw new Error("Invalid Chrome action.");
  const deadline = Date.now() + left - 350;
  const active = () => Date.now() < deadline;
  if (command.action === "tabs") {
    await claim();
    return { tabs: await tabs.mine(), groups: [], mode: "Background", limits: "No side panel is open, so these are only the tabs you opened in this thread. Open a page with open" + (granted ? "." : ": the first use asks the person.") + " A button that pays, deletes, sends, publishes, comments, follows, likes or accepts asks the person each time. Groups" + (real() ? "" : ", screenshots, steps") + " and the person's own tabs need the side panel." };
  }
  if (!granted) throw new Error("The person hasn't allowed tabs of your own.");
  if (command.action === "open") {
    if (!site(command.url, tabs.books)) throw new Error("Chrome can't open the URL.");
    if (!await siteAccess(command.url)) throw new Error("Chrome keeps Agentbook off " + new URL(command.url).host + ". The person can change that under Extensions, Agentbook, Site access.");
    await claim();
    return { tab: await tabs.open(command.url, active), site: new URL(command.url).origin };
  }
  if (command.action === "close") {
    await tabs.pick(command.tabs);
    await claim();
    await tabs.close(command.tabs);
    return { closed: command.tabs };
  }
  if (command.action === "group" || command.action === "ungroup") throw new Error("Only with Agentbook's side panel open.");
  const one = real() && asStep(command);
  if (one || command.action === "steps") {
    if (!real()) throw new Error("Update Agentbook for Chrome to use steps.");
    // One of the thread's own, before Chrome's debugger goes near the tab.
    await tabs.pick([command.tab]);
    const run = { tabs, tab: command.tab, approved, end: deadline - 1500, claim, still: ask.still, t: await inTime(ask.control(command.tab), deadline) };
    if (command.action === "steps") {
      const { done, need } = await runSteps({ ...run, steps: command.steps });
      if (need) throw Object.assign(new Needs(need), { done });
      return done;
    }
    const { done, need } = await runSteps({ ...run, steps: [one as Step] });
    if (need) throw new Error("The button changed. Read the tab again.");
    if (done.error) throw new Error(done.error);
    const { do: _, ...result } = done.steps[0];
    return done.shot || { tab: command.tab, ...result };
  }
  if (command.action === "screenshot") throw new Error("Only with Agentbook's side panel open.");
  const s = await tabs.snapshot(command.tab, "frame" in command ? command.frame : undefined);
  if (command.action === "frames") {
    await claim();
    return { tab: s.tab, frames: await tabs.frames(s) };
  }
  if (command.action === "click" || command.action === "fill") {
    const { target } = await tabs.page(s, { op: "preview", command, ticket: id });
    if (!target) throw new Error("Control no longer available.");
    if (target.grave) {
      const need = needFor(s, target);
      // The very button the person said yes to, on that page.
      if (approved !== JSON.stringify(need)) throw new Needs(need);
    }
  }
  if (!active()) throw new Error("Chrome request expired.");
  await claim();
  const result = await tabs.page(s, { op: "run", command, ticket: id });
  return { tab: s.tab, ...(s.frame && { frame: s.frame.ref }), ...result };
}

// `taken`: whether an unattended run from a panel has the thread, or is about to.
export function watchWork(taken: (post: string) => boolean) {
  let listening = false;
  let quiet = 0;
  // The threads served now.
  const serving = new Set<string>();
  // Their tabs, for as long as the worker lives: what an agent read of a page stays good while its person thinks.
  const held = new Map<string, { profile: string; tabs: OwnTabs }>();
  async function tabsOf(book: Book, post: string) {
    const has = held.get(post);
    if (has?.profile === book.id) return has.tabs;
    const { books = [book.origin], agents, threads } = await book.home();
    const t = threads.find((x) => x.id === post);
    const name = wholeName(t?.label, agents.find((a) => a.id === t?.agent)?.name) || "Agentbook";
    const tabs = await OwnTabs.of(ownKey(book.id, post), name.slice(0, 80), [...books, book.origin]);
    held.set(post, { profile: book.id, tabs });
    tabs.observe(() => {});
    return tabs;
  }
  // The thread that opened a tab, also before this worker's time.
  async function owner(tab: number): Promise<{ post: string; tabs: OwnTabs; book: Book } | null> {
    const profile = await saved();
    if (!profile) return null;
    const book = new Book(profile, chrome.windows.WINDOW_ID_NONE);
    const all = await chrome.storage.session.get<Record<string, { tabs?: number[] }>>(null);
    const at = ownKey(profile.id);
    const key = Object.keys(all).find((k) => k.startsWith(at) && all[k].tabs?.includes(tab));
    if (!key) return null;
    const post = key.slice(at.length);
    return { post, tabs: await tabsOf(book, post), book };
  }

  // Chrome's debugger on their tabs, from the first use until a while after the last.
  const controlled = new Map<number, { t: Promise<DebugTab>; timer: ReturnType<typeof setTimeout> }>();
  function release(tab: number) {
    const c = controlled.get(tab);
    if (!c) return;
    clearTimeout(c.timer);
    controlled.delete(tab);
    leaving.set(tab, c.t.then((t) => t.off()).catch(() => {}).finally(() => leaving.delete(tab)));
  }
  // Off a tab, and what a worker from before this one left on: done before the debugger goes on again, or the end of the
  // one would take the other along.
  const leaving = new Map<number, Promise<void>>();
  const swept = !real() ? Promise.resolve() : chrome.debugger.getTargets().then(async (all) => {
    await Promise.all(all.map(({ tabId, attached }) => tabId && attached && chrome.debugger.detach({ tabId }).catch(() => {})));
  }).catch(() => {});
  async function control(tab: number): Promise<DebugTab> {
    await swept;
    await leaving.get(tab);
    const had = controlled.get(tab);
    clearTimeout(had?.timer);
    const gone = had && await had.t.then((t) => !!t.detached || t.stuck, () => true);
    if (gone) {
      release(tab);
      await leaving.get(tab);
    }
    const t = had && !gone ? had.t : inTime(DebugTab.on(tab), Date.now() + 10_000);
    // A dialog waits for its answer: without the debugger it would come up in front of the person.
    const quiet = () => void t.then((d) => { if (d.dialog) controlled.set(tab, { t, timer: setTimeout(() => release(tab), 5 * HOLD) }); else release(tab); }, () => controlled.delete(tab));
    controlled.set(tab, { t, timer: setTimeout(quiet, HOLD) });
    return t;
  }

  async function serve(book: Book, post: string) {
    if (serving.has(post) || taken(post)) return;
    serving.add(post);
    const client = crypto.randomUUID();
    let last = Date.now();
    const answer = async (request: BrowserRequest) => {
      let result: string;
      try {
        const tabs = await tabsOf(book, post);
        const say = (op: "claim" | "still") => () => book.channel(post, client, op, request.id);
        result = JSON.stringify(await act(tabs, request, { claim: say("claim"), still: say("still"), control }));
        if (result.length > (request.command.action === "steps" || request.command.action === "screenshot" ? 1_064_000 : 64000)) throw new Error("Page result too large.");
      } catch (e) {
        if (e instanceof Needs) await book.channel(post, client, "needs", request.id, JSON.stringify(e.need) + ("done" in e ? "\n" + JSON.stringify(e.done) : ""));
        else if (e instanceof BookError) throw e;
        else await book.channel(post, client, "refuse", request.id, e.message);
        return;
      }
      await book.channel(post, client, "answer", request.id, result);
    };
    try {
      if ((await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL" as chrome.runtime.ContextType.SIDE_PANEL] })).length) await pause(PANEL);
      while (Date.now() - last < QUIET) {
        const { request } = await book.channel(post, client, "next", undefined, undefined, true);
        if (!request) continue;
        last = Date.now();
        // The run's own call takes the thread over, with what's asked.
        if (taken(post)) await pause(PANEL);
        // One that expired meanwhile is the agent's to ask again.
        // Stopped partway, too: then off its tabs at once.
        await answer(request).catch((e) => {
          for (const id of held.get(post)?.tabs.ids || []) release(id);
          if (!(e instanceof BookError && e.status === 409)) throw e;
        });
      }
      await book.channel(post, client, "close");
    } catch {
      // A panel took the thread over, the hub went, or Chrome was disconnected. The agent's next look at the tabs
      // brings the thread back here.
    } finally {
      serving.delete(post);
    }
  }

  // The milliseconds since the person last had this Chrome in front, if they did since Chrome started.
  async function idle() {
    const w = await chrome.windows.getLastFocused().catch(() => null);
    if (w?.focused) await chrome.storage.session.set({ used: Date.now() });
    const { used } = await chrome.storage.session.get<{ used?: number }>("used");
    return used && Date.now() - used;
  }

  // Goes on for as long as the worker lives. Each answer takes the hub 20 seconds at most, less than Chrome gives a
  // worker with nothing to do.
  async function listen() {
    if (listening || Date.now() < quiet) return;
    listening = true;
    let failed = 0;
    try {
      for (;;) {
        const profile = await saved();
        if (!profile) return;
        try {
          const book = new Book(profile, chrome.windows.WINDOW_ID_NONE);
          const posts = await book.work(await idle());
          failed = 0;
          if ((await saved())?.id === profile.id) for (const post of posts) void serve(book, post);
        } catch (e) {
          if (e instanceof BookError && e.status >= 400 && e.status < 500) {
            // Disconnected, and perhaps connected again since.
            if (e.status !== 401) quiet = Date.now() + OLD;
            return;
          }
          await pause(Math.min(25_000, 1000 * 2 ** ++failed));
        }
      }
    } finally { listening = false; }
  }

  // Stop, on a page an agent has: the thread stops, and asks again before going on in Chrome.
  chrome.runtime.onMessage.addListener((message: { stop?: string }, sender) => {
    const tab = sender.tab?.id;
    if (sender.id !== chrome.runtime.id || !message?.stop || !tab) return;
    void stop(tab).catch(() => {});
  });
  async function stop(tab: number) {
    const own = await owner(tab);
    if (!own) return;
    for (const id of own.tabs.ids) release(id);
    await own.book.stop(own.post);
  }
  // Cancel, where Chrome says that Agentbook is debugging: a Stop as good as ours.
  chrome.debugger?.onDetach.addListener(({ tabId }, reason) => { if (tabId && reason === "canceled_by_user") void stop(tabId).catch(() => {}); });
  // The tab in front in each window, and the one before.
  const fronts = new Map<number, [now: number, before?: number]>();
  void chrome.tabs.query({ active: true }).then((all) => { for (const t of all) if (!fronts.has(t.windowId)) fronts.set(t.windowId, [t.id!]); });
  chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
    const now = fronts.get(windowId)?.[0];
    if (now !== tabId) fronts.set(windowId, [tabId, now]);
  });
  chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId }) => void (async () => {
    const own = await owner(sourceTabId);
    if (!own) return;
    const t = await chrome.tabs.get(tabId);
    const [now, before] = fronts.get(t.windowId) || [];
    await own.tabs.adopt(tabId, sourceTabId, t.active ? (now === tabId ? before : now) : undefined);
  })().catch(() => {}));
  chrome.tabs.onRemoved.addListener((id) => {
    release(id);
    void owner(id).then((own) => own?.tabs.lost(id)).catch(() => {});
  });

  // Chrome stops a worker now and then, and the alarm starts one again.
  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === ALARM) void listen(); });
  chrome.runtime.onStartup.addListener(() => void listen());
  chrome.runtime.onInstalled.addListener(() => void listen());
  chrome.windows.onFocusChanged.addListener((id) => {
    if (id !== chrome.windows.WINDOW_ID_NONE) void chrome.storage.session.set({ used: Date.now() });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.connection) return;
    quiet = 0;
    for (const tab of [...controlled.keys()]) release(tab);
    for (const { tabs } of held.values()) tabs.dispose();
    held.clear();
    void listen();
  });
  void chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  void listen();
}
