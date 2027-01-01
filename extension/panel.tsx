import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { BrowserHome } from "../plugin/shared/browser.ts";
import type { ChromeStart } from "../plugin/shared/chrome.ts";
import { wholeName } from "../plugin/shared/ids.ts";
import { prOfPage } from "../plugin/shared/prs.ts";
import { IconSprite } from "../web/components/Icon.tsx";
import { MenuPick } from "../web/components/MenuPick.tsx";
import { Toaster } from "../web/components/Toaster.tsx";
import { plainMentions } from "../web/lib/mentions.tsx";
import type { Thread } from "../web/lib/types.ts";
import { foldPics, knownFiles, namedFiles, typedText } from "../web/components/thread/msg-pics.ts";
import { setStaged, useStaged } from "../web/components/thread/staged.tsx";
import { Pairing } from "./pairing.tsx";
import type { Connection } from "./pairing.tsx";
import { Book, BookError, grant, hostAccess, pause } from "./connection.ts";
import { Answer, Approval, Icon, QuestionBox, Said, Small } from "./parts.tsx";
import type { Mode } from "./actions.ts";
import { answerWith } from "./app-api.ts";
import { Art } from "./art.tsx";
import { Composer } from "./composer.tsx";
import { keepThread } from "./home.ts";
import { Kit, takeHome } from "./kit.tsx";
import { useLaunch } from "./launch.ts";
import { Top } from "./threads.tsx";
import { useShown, useTabs } from "./use-tabs.ts";
import { useThread } from "./use-thread.ts";
import { requestRun } from "./run.ts";
import type { RunStatus } from "./run.ts";
import { ConfirmRun, RunBar, useRun } from "./unattended.tsx";
import { ScreenshotReview } from "./screenshot.tsx";
import type { Tabs, Snapshot } from "./tabs.ts";

type Frame = Awaited<ReturnType<Tabs["frames"]>>[number];
function App() {
  return <Pairing>{(session, disconnect) => <Panel key={session.book.id} session={session} disconnect={disconnect} />}</Pairing>;
}

function Panel({ session, disconnect }: { session: Connection; disconnect: (e?: Error) => void }) {
  const { book, tab, windowId } = session;
  // The chips read the app's store from their first draw.
  const [data, setData] = useState(() => {
    answerWith(book);
    takeHome(session.home);
    return session.home;
  });
  useEffect(() => answerWith(book), [book]);
  const [start, setStart] = useState<{ n: number; id?: string }>({ n: 0, id: session.last });
  const [mode, setMode] = useState<Mode>("Auto");
  const [run, setRun] = useState<RunStatus>();
  const [error, setError] = useState("");
  useEffect(() => {
    const revoked = async () => {
      if (!await chrome.permissions.contains(hostAccess(book.origin))) disconnect(new Error("Agentbook site access removed."));
    };
    chrome.permissions.onRemoved.addListener(revoked);
    return () => chrome.permissions.onRemoved.removeListener(revoked);
  }, [book]);
  const fail = (e: Error) => {
    if (e instanceof BookError && (e.status === 401 || e.message.startsWith("Account changed"))) disconnect(e);
    else setError(e.message);
  };
  const refresh = () => void book.home().then((home) => { takeHome(home); setData(home); }, fail);
  // What changed in agentbook since the panel was last in front: a new workspace, an agent back online.
  useEffect(() => {
    const seen = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", seen);
    };
  }, [book]);
  const updateRun = (s: RunStatus) => {
    setRun(s);
    setMode("Auto");
    if (s.error) setError(s.error);
    if (s.post) setStart(prev => prev.id === s.post ? prev : { n: prev.n + 1, id: s.post });
  };
  useRun(book, tab, run, updateRun);
  const select = (id?: string) => {
    setRun(undefined);
    if (mode === "Unattended") setMode("Auto");
    setError("");
    setStart((s) => ({ n: s.n + 1, id }));
  };
  return <Conversation key={start.n} {...{ book, data, refresh, tab, windowId, run, updateRun, mode, setMode, fail, error, setError, select, disconnect }} initial={start.id} />;
}

interface Props {
  book: Book;
  run?: RunStatus;
  updateRun: (s: RunStatus) => void;
  data: BrowserHome;
  refresh: () => void;
  tab: number;
  windowId: number;
  mode: Mode;
  setMode: (m: Mode) => void;
  fail: (e: Error) => void;
  error: string;
  setError: (value: string) => void;
  select: (id?: string) => void;
  disconnect: (e?: Error) => void;
  initial?: string;
}

function Conversation({ book, data, refresh, tab: home, windowId, run, updateRun, mode, setMode, fail, error, setError, select, disconnect, initial }: Props) {
  const books = [book.origin, ...(data.books || [])];
  const { tabs, web, title: page, current, none, changed } = useTabs(books, windowId, home);
  const t = useThread(book, tabs, initial, mode, fail);
  useEffect(() => void keepThread(home, book.id, t.post), [t.post]);
  // An approval behind another tab shows on the toolbar (worker.ts). Chrome can stop the worker meanwhile: a new
  // connection starts the worker again.
  const unseen = !useShown() && !!t.review;
  useEffect(() => {
    if (!unseen) return;
    let port: chrome.runtime.Port;
    const connect = () => {
      port = chrome.runtime.connect({ name: page });
      port.onDisconnect.addListener(connect);
    };
    connect();
    return () => port.disconnect();
  }, [unseen]);
  const launch = useLaunch(!!data.app, () => void book.addWorkspace().catch(fail));
  const files = useStaged(t.box);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<Snapshot>();
  const [plan, setPlan] = useState<{
    pages: chrome.tabs.Tab[]; docs: string[]; agent: BrowserHome["agents"][number]; text: string; how?: ChromeStart;
  }>();
  // While pointing: the page's frames, the one pointed in, and the one to move to.
  const [frames, setFrames] = useState<Frame[]>([]);
  const [inside, setInside] = useState("");
  const moving = useRef<string>(undefined);
  const chat = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLElement>(null);
  const bottom = useRef(true);
  const oldHeight = useRef(0);
  const listed = data.threads.find((s) => s.id === (t.post || initial));
  const agentId = run?.agent || t.current?.agent || listed?.agent || launch?.agent;
  const who = data.agents.find((a) => a.id === agentId);
  const selected = tabs.selected;
  const running = t.busy || t.live || !!run?.active;
  const events = run ? [...run.events, ...t.events] : t.events;
  const title = plainMentions(t.current?.title || t.current?.prompt || wholeName(t.current?.label, who?.name) || listed?.title || t.opening);
  const going = !!(t.post || initial || t.opening);
  const canPoint = !running && !t.sending && !adding && !preview;
  const blocked = run?.active || !!plan || t.sending || picking || adding || !!preview || !!t.review || !who || who.offline;
  const canSend = !blocked && !!t.draft.trim();
  const focus = (tab: number) => void tabs.focus(tab).catch(fail);
  const sent = () => {
    setStaged(t.box, []);
    if (!t.post) launch?.started();
  };
  const send = () => {
    if (!canSend) return;
    // What the hub takes of a message: past that, the end would be cut off.
    const size = t.draft.trim().length, most = t.post ? 12_000 : 8_000;
    if (size > most) return setError(`Message too long: ${size.toLocaleString()} of ${most.toLocaleString()} characters.`);
    bottom.current = true;
    setError("");
    if (mode === "Unattended") {
      if (running) return setError("Wait for the current turn.");
      if (!web.length) return setError("No web tabs in the window.");
      setAdding(true);
      void Promise.all(web.map(async tab => {
        const root = await chrome.webNavigation.getFrame({ tabId: tab.id!, frameId: 0 });
        if (!root?.documentId || root.url !== tab.url) throw new Error("Page changed. Review the tabs again.");
        return root.documentId;
      })).then(docs => setPlan({ pages: web, docs, agent: who!, text: t.draft.trim(), how: launch?.how }), fail).finally(() => setAdding(false));
    } else void t.send(who!.id, files, launch?.how, sent);
  };
  const startRun = async () => {
    if (!plan || adding || running || !who) return;
    setAdding(true);
    try {
      if (plan.agent.id !== who.id || plan.pages.some(p => !web.some(t => t.id === p.id && t.url === p.url))) throw new Error("Tabs changed. Review the tabs again.");
      if (!await grant(...plan.pages.map(p => p.url!))) throw new Error("Chrome denied site access.");
      const ids = files.length ? await book.upload(files) : undefined;
      const valid = await Promise.all(plan.pages.map(async (tab, i) => {
        const root = await chrome.webNavigation.getFrame({ tabId: tab.id!, frameId: 0 });
        return root?.documentId === plan.docs[i] && root.url === tab.url;
      }));
      if (valid.includes(false)) throw new Error("Page changed. Review the tabs again.");
      const scope = await tabs.handoff(plan.pages, plan.docs);
      const started = await requestRun({
        op: "run", account: { id: book.id, origin: book.origin, user: book.user }, books,
        tab: home, title: page, windowId, agent: plan.agent.id, post: t.post, text: plan.text, how: plan.how, files: ids, scope,
      });
      if (started) {
        t.setDraft("");
        sent();
        updateRun(started);
      }
    } catch (e) { fail(e); }
    finally { setAdding(false); setPlan(undefined); }
  };

  useLayoutEffect(() => {
    const el = chat.current!;
    if (oldHeight.current) {
      el.scrollTop += el.scrollHeight - oldHeight.current;
      oldHeight.current = 0;
    } else if (bottom.current) el.scrollTop = el.scrollHeight;
  }, [plan, t.messages.length, events.length, t.step?.id, t.review, t.question, t.opening, error]);

  // Both buttons stay on without a page, and say why there's none.
  const onPage = (act: (tab: chrome.tabs.Tab) => Promise<void>) => {
    setError(none);
    if (current) void act(current);
  };
  async function screenshot(tab: chrome.tabs.Tab) {
    setAdding(true);
    try {
      if (!await grant(tab.url!)) throw new Error("Chrome denied site access.");
      setPreview(await tabs.snapshot(tab.id!));
    } catch (e) { fail(e); }
    finally { setAdding(false); }
  }
  async function point(tab: chrome.tabs.Tab) {
    setAdding(true);
    setPicking(true);
    moving.current = undefined;
    try {
      if (!await grant(tab.url!)) throw new Error("Chrome denied site access.");
      setFrames(await tabs.frames(await tabs.snapshot(tab.id!)));
      let at = "";
      for (;;) {
        setInside(at);
        await tabs.point(tab.id!, at || undefined);
        if (moving.current === undefined) break;
        at = moving.current;
        moving.current = undefined;
      }
      input.current?.focus();
    } catch (e) { fail(e); }
    finally { setPicking(false); setAdding(false); setFrames([]); changed(); }
  }
  // Pointing starts on the page. Moving to one of its frames ends that, and starts again inside.
  async function pointIn(frame: string) {
    try {
      const site = frames.find((f) => f.frame === frame)?.site;
      if (site && !await grant(site)) throw new Error("Chrome denied site access.");
      moving.current = frame;
      while (moving.current !== undefined) {
        await tabs.cancel();
        await pause(80);
      }
    } catch (e) { fail(e); }
  }

  // A file an agent hands over is a message with no words. As in the app, the reply that comes next takes it.
  const known = knownFiles({} as Thread, t.current?.files);
  const said = foldPics(t.messages, known).map((m) => ({
    ...m, text: m.from === "human" ? typedText(m.text) : m.text, files: [...namedFiles(m, known), ...m.file_id ? [{ id: m.file_id, name: "File" }] : []].map((f) => ({ ...known.get(f.id) || f, post: t.post })),
  })).filter((m) => m.text?.trim() || m.files.length);
  const feed = [
    ...said.map((m) => ({ at: m.at, key: m.id, step: false, item: m.from === "human" ? <Said text={m.text} files={m.files} book={book} /> : <Answer text={m.text} files={m.files} book={book} /> })),
    ...events.map((e, i) => ({ at: e.at, key: "event" + i, step: true, item: <button className="event" disabled={!e.tab || !web.some((s) => s.id === e.tab)} onClick={() => focus(e.tab!)}>
      <Icon name={e.blocked ? "alert" : e.tab ? "screen" : "tabs"} /><span className="clip">{e.label}</span>{e.tab && <Icon name="right" />}
    </button> })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const entries: React.ReactNode[] = [];
  for (let i = 0; i < feed.length;) {
    const start = i;
    if (feed[i].step) while (feed[i]?.step) i++;
    else i++;
    const recent = i - start > 3 ? i - 2 : start;
    const row = (e: typeof feed[number]) => <div className="entry" key={e.key}>{e.item}</div>;
    if (recent > start) entries.push(<details className="steps" key={"steps" + feed[start].key}>
      <summary>{recent - start} earlier steps</summary>
      {feed.slice(start, recent).map(row)}
    </details>);
    entries.push(...feed.slice(recent, i).map(row));
  }

  return <>
    <Top home={data} host={new URL(book.origin).host} off={!!run?.active} refresh={refresh} select={select} search={(typed) => book.search(typed)} pr={prOfPage(current?.url)}
      thread={going ? { id: t.post || initial || "", title: title || "Thread", agent: agentId || "", state: t.question || t.current?.effective === "needs" ? "needs" : running || t.opening ? "working" : undefined } : undefined}
      open={() => void book.show(t.post).catch(fail)} disconnect={() => disconnect()} />
    <main>
    <div className="chat" ref={chat} tabIndex={0} aria-label="Conversation" onLoadCapture={() => {
      // A picture takes its room once it's here.
      if (bottom.current) chat.current!.scrollTop = chat.current!.scrollHeight;
    }} onScroll={(e) => {
      const el = e.currentTarget;
      bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    }}>
      {t.hasMore && <button className="earlier" onClick={() => { oldHeight.current = chat.current!.scrollHeight; void t.more().catch(fail); }}>Earlier messages</button>}
      {!plan && !run?.active && !going && <Art />}
      {t.opening && <Said text={t.opening} book={book} />}
      {entries}
      {plan && <Said text={plan.text} book={book} />}
      {t.current?.failed && <div role="alert">{t.current.failed.error}</div>}
      {(t.opening || (running && !t.question && !t.review)) && <div className="progress" role="status"><span className="dot" /><span className="clip">{t.opening || (run?.active && !run.post) ? "Starting…" : t.step?.title || t.current?.doing || "Working…"}</span></div>}
    </div>
    <footer>
      {error && <div className="error" role="alert"><span>{error}</span><Small name="close" label="Dismiss" onClick={() => setError("")} /></div>}
      {!who && <button className="outline" onClick={() => book.show()}>Add an agent<Icon name="open" /></button>}
      {!error && (t.lost ? <div role="status">{t.lost}</div> : who?.offline && <div role="status">{who.machine} is offline.</div>)}
      {preview ? <ScreenshotReview source={preview} tabs={tabs} attach finish={(image) => {
        if (image) tabs.attachment = { tab: preview, image };
        else if (tabs.attachment?.tab === preview) tabs.attachment = undefined;
        setPreview(undefined);
      }} /> : t.review?.preview ? <ScreenshotReview source={t.review.preview} tabs={tabs} finish={(image) => t.review?.decide(!!image, image)} /> :
        t.review ? <Approval key={t.review.verb} review={t.review} focus={focus} /> :
        t.question ? <QuestionBox key={t.question.id} question={t.question} book={book} fail={fail} /> : null}
      {picking && <div className="row picking"><Icon name="target" /><span>Choose an element</span>
        {frames.length > 0 && <Kit><MenuPick id="frame" label="Frame" onPick={(v) => void pointIn(v)}
          face={<span className="opt-v">{inside ? "Frame " + (frames.findIndex((f) => f.frame === inside) + 1) : "Page"}</span>}
          rows={[{ value: "", text: "Page", on: !inside }, ...frames.map((f, i) => ({ value: f.frame, text: "Frame " + (i + 1), note: new URL(f.site).host, on: f.frame === inside }))]} /></Kit>}
        <Small name="close" label="Stop picking" onClick={() => void tabs.cancel()} /></div>}
      {run?.active ? <RunBar run={run} fail={fail} /> : plan ?
        <ConfirmRun pages={plan.pages} agent={plan.agent.name + " @ " + plan.agent.machine} attached={!!tabs.attachment} frame={selected?.tab.frame?.url} pending={adding} close={() => setPlan(undefined)} start={() => void startRun()} /> :
        <Composer profile={book.id} input={input} draft={t.box} site={current && new URL(current.url!).host} thread={t.current} launch={going ? undefined : launch}
          busy={t.sending || picking} running={running} stopping={t.stopping} canPoint={canPoint} canSend={canSend} tabs={tabs}
          mode={mode} setMode={setMode} full={!!data.app} locked={!!t.review || t.sending || adding || !!preview}
          point={() => onPage(point)} screenshot={() => onPage(screenshot)} review={() => setPreview(tabs.attachment!.tab)}
          focus={focus} changed={changed} send={send} stop={() => void t.stop()} />}
    </footer>
    </main>
    <Kit><IconSprite /><Toaster /></Kit>
  </>;
}

createRoot(document.getElementById("root")!).render(<App />);
