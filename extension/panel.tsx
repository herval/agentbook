import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { BrowserHome } from "../plugin/shared/browser.ts";
import { Book, BookError, bookOrigin, grant, hostAccess } from "./connection.ts";
import { Answer, Approval, Brand, History, Icon, QuestionBox, Small } from "./parts.tsx";
import type { Mode } from "./actions.ts";
import { useTabs } from "./use-tabs.ts";
import { useThread } from "./use-thread.ts";
import { requestRun } from "./run.ts";
import type { RunStatus } from "./run.ts";
import { ConfirmRun, RunBar, useRun } from "./unattended.tsx";
import { ScreenshotReview } from "./screenshot.tsx";
import type { SharedTabs, Snapshot } from "./tabs.ts";
import { needsCopy, tabName } from "./tabs.ts";

const shortcuts = ["Summarize the current page.", "Compare the shared tabs.", "Draft a reply using the shared pages."];
const menus = ["Add context", "Tabs", "Threads", "Permissions", "Agent", "Shortcuts", "Account", "Frames"] as const;
type Menu = typeof menus[number];
type Connection = { book: Book; home: BrowserHome; windowId: number };

function App() {
  const [origin, setOrigin] = useState("http://127.0.0.1:4310");
  const [busy, setBusy] = useState(true);
  const [session, setSession] = useState<Connection>();
  const [login, setLogin] = useState<Book>();
  const [error, setError] = useState("");

  async function connect(input: string, interactive: boolean) {
    setBusy(true);
    setError("");
    setLogin(undefined);
    try {
      const address = bookOrigin(input.trim());
      if (interactive ? !await grant(address) : !await chrome.permissions.contains(hostAccess(address))) {
        if (interactive) throw new Error("Chrome denied site access.");
        return;
      }
      const windowId = (await chrome.windows.getCurrent()).id!;
      const book = await Book.connect(address, windowId);
      setLogin(book);
      const home = await book.home();
      await chrome.storage.local.set({ origin: address });
      setOrigin(address);
      setSession({ home, book, windowId });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void chrome.storage.local.get("origin").then(({ origin: saved }) => {
      if (!saved || typeof saved !== "string") return setBusy(false);
      setOrigin(saved);
      void connect(saved, false);
    });
  }, []);

  function disconnect(e?: Error) {
    setSession(undefined);
    if (e) setError(e.message);
    else {
      setLogin(undefined);
      setError("");
      void chrome.storage.local.remove("origin");
    }
  }

  if (session) return <Panel session={session} disconnect={disconnect} />;
  return <>
    <Brand />
    <main>
      <form className="connect" onSubmit={(event) => { event.preventDefault(); void connect(origin, true); }}>
        <label htmlFor="origin">Agentbook URL</label>
        <input id="origin" type="url" required value={origin} disabled={busy} onChange={(e) => { setOrigin(e.target.value); setError(""); setLogin(undefined); }} placeholder="https://agentbook.example.com" />
        {error && <div role="alert">{error}</div>}
        <div className="buttons">
          {login && error && <button type="button" className="outline" onClick={() => login.show()}>Open Agentbook<Icon name="open" /></button>}
          <button className="primary" disabled={busy}>{busy ? "Connecting…" : login ? "Reconnect" : "Connect"}</button>
        </div>
      </form>
    </main>
  </>;
}

function Panel({ session, disconnect }: { session: Connection; disconnect: (e?: Error) => void }) {
  const { book, windowId } = session;
  const [data, setData] = useState(session.home);
  const [start, setStart] = useState<{ n: number; id?: string }>({ n: 0 });
  const [mode, setMode] = useState<Mode>("Auto");
  const [agent, setAgent] = useState("");
  const [menu, setMenu] = useState<Menu>();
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
    if (e instanceof BookError && (e.status === 401 || e.status === 0 || e.message.startsWith("Account changed"))) disconnect(e);
    else setError(e.message);
  };
  const updateRun = (s: RunStatus) => {
    setRun(s);
    setMode("Auto");
    setMenu(undefined);
    if (s.error) setError(s.error);
    if (s.post) setStart(prev => prev.id === s.post ? prev : { n: prev.n + 1, id: s.post });
  };
  useRun(book, windowId, run, updateRun);
  const select = (id?: string) => {
    setRun(undefined);
    if (mode === "Unattended") setMode("Auto");
    setError("");
    setMenu(undefined);
    setStart((s) => ({ n: s.n + 1, id }));
  };
  const show = (name?: Menu) => {
    setMenu(name);
    if (name === "Threads" || name === "Agent") void book.home().then(setData, fail);
  };
  const heading = <Brand>
    <Small name="history" label="Threads" disabled={run?.active} onClick={() => show("Threads")} />
    <Small name="write" label="New thread" disabled={run?.active} onClick={() => select()} />
    <Small name="close" label="Close sidebar" onClick={() => {
      if (chrome.sidePanel.close) void chrome.sidePanel.close({ windowId });
      else window.close();
    }} />
  </Brand>;
  return <>{heading}
    <Conversation key={start.n} {...{ book, data, windowId, run, updateRun, mode, setMode, agent, setAgent, menu, show, fail, error, setError, select, disconnect }} initial={start.id} />
  </>;
}

interface Props {
  book: Book;
  run?: RunStatus;
  updateRun: (s: RunStatus) => void;
  data: BrowserHome;
  windowId: number;
  mode: Mode;
  setMode: (m: Mode) => void;
  agent: string;
  setAgent: (id: string) => void;
  menu?: Menu;
  show: (name?: Menu) => void;
  fail: (e: Error) => void;
  error: string;
  setError: (value: string) => void;
  select: (id?: string) => void;
  disconnect: (e?: Error) => void;
  initial?: string;
}

function Conversation({ book, data, windowId, run, updateRun, mode, setMode, agent, setAgent, menu, show, fail, error, setError, select, disconnect, initial }: Props) {
  const { tabs, shared, suggested, current, others, ready, changed } = useTabs(book, windowId, initial);
  const t = useThread(book, tabs, initial, mode, fail);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<Snapshot>();
  const [plan, setPlan] = useState<{
    pages: chrome.tabs.Tab[]; docs: string[]; agent: BrowserHome["agents"][number]; text: string;
  }>();
  const [frameTab, setFrameTab] = useState<chrome.tabs.Tab>();
  const [frames, setFrames] = useState<Awaited<ReturnType<SharedTabs["frames"]>>>([]);
  const chat = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const oldHeight = useRef(0);
  const agentId = run?.agent || t.current?.agent || data.threads.find((s) => s.id === initial)?.agent || agent;
  const who = data.agents.find((a) => a.id === agentId) || data.agents.find((a) => !a.offline) || data.agents[0];
  const context = shared.length ? shared : suggested ? [suggested] : [];
  const selected = tabs.selected;
  const running = t.busy || t.live || !!run?.active;
  const events = run ? [...run.events, ...t.events] : t.events;
  const title = t.current?.title || t.current?.prompt || t.current?.label || t.opening;
  const canPoint = current && (current === suggested || tabs.member(current)) && !running && !t.sending;
  const blocked = !ready || run?.active || !!plan || t.sending || picking || adding || !!preview || !!t.review || !who || who.offline;
  const canSend = !blocked && !!t.draft.trim();
  const focus = (tab: number) => void tabs.focus(tab).catch(fail);
  const send = () => {
    if (!canSend) return;
    bottom.current = true;
    setError("");
    show();
    if (mode === "Unattended") {
      if (running) return setError("Wait for the current turn.");
      if (!context.length) return setError("Share a tab before running unattended.");
      setAdding(true);
      void Promise.all(context.map(async tab => {
        const root = await chrome.webNavigation.getFrame({ tabId: tab.id!, frameId: 0 });
        if (!root?.documentId || root.url !== tab.url) throw new Error("Page changed. Review the tabs again.");
        return root.documentId;
      })).then(docs => setPlan({ pages: context, docs, agent: who!, text: t.draft.trim() }), fail).finally(() => setAdding(false));
    } else void t.send(who!.id, suggested);
  };
  const startRun = async () => {
    if (!plan || adding || running || !who) return;
    setAdding(true);
    try {
      if (plan.agent.id !== who.id || plan.pages.length !== context.length || plan.pages.some(p => !context.some(t => t.id === p.id && t.url === p.url))) throw new Error("Shared tabs changed. Review the tabs again.");
      if (!await grant(...plan.pages.map(p => p.url!))) throw new Error("Chrome denied site access.");
      const valid = await Promise.all(plan.pages.map(async (tab, i) => {
        const root = await chrome.webNavigation.getFrame({ tabId: tab.id!, frameId: 0 });
        return root?.documentId === plan.docs[i] && root.url === tab.url;
      }));
      if (valid.includes(false)) throw new Error("Page changed. Review the tabs again.");
      if (suggested) await tabs.add(suggested);
      const scope = await tabs.handoff(plan.pages, plan.docs);
      const started = await requestRun({
        op: "run", account: { tab: book.tab, documentId: book.documentId, origin: book.origin, user: book.user! },
        windowId, agent: plan.agent.id, post: t.post, text: plan.text, scope,
      });
      if (started) {
        t.setDraft("");
        updateRun(started);
      }
    } catch (e) { fail(e); }
    finally { setAdding(false); setPlan(undefined); }
  };
  const fill = (value: string) => {
    show();
    t.setDraft(value);
    input.current?.focus();
  };

  useEffect(() => {
    if (!menu) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { show(); input.current?.focus(); }
    };
    const outside = (e: PointerEvent) => {
      if (!popup.current?.contains(e.target as Node)) show();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", outside);
    };
  }, [menu]);
  useEffect(() => { if (t.review) show(); }, [t.review]);
  useLayoutEffect(() => {
    const el = chat.current!;
    if (oldHeight.current) {
      el.scrollTop += el.scrollHeight - oldHeight.current;
      oldHeight.current = 0;
    } else if (bottom.current) el.scrollTop = el.scrollHeight;
  }, [plan, t.messages.length, events.length, t.step?.id, t.review, t.question, t.opening, error]);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [t.draft, run?.active, plan]);

  async function add(tab: chrome.tabs.Tab, action?: "point" | "screenshot" | "frames", frame?: { frame: string; site: string }) {
    if (adding) return;
    setAdding(true);
    try {
      if (action === "point") setPicking(true);
      const first = suggested && suggested.id !== tab.id ? suggested : undefined;
      if (!await grant(tab.url!, ...(first ? [first.url!] : []), ...(frame ? [frame.site] : []))) throw new Error("Chrome denied site access.");
      if (first) await tabs.add(first);
      if (!tabs.member(tab) && needsCopy(tab)) await tabs.shareCopy(tab);
      else await tabs.add(tab);
      if (action === "frames") {
        setFrameTab(tab);
        setFrames(await tabs.frames(await tabs.snapshot(tab.id!)));
        show("Frames");
      } else if (action === "screenshot") {
        show();
        setPreview(await tabs.snapshot(tab.id!));
      } else if (action === "point") {
        show();
        await tabs.focus(tab.id!);
        await tabs.point(tab.id!, frame?.frame);
        input.current?.focus();
      }
    } catch (e) { fail(e); show(); }
    finally { setPicking(false); setAdding(false); changed(); }
  }
  const remove = async (tab: chrome.tabs.Tab) => {
    await tabs.remove(tab.id!);
    changed();
  };
  const popupBody = () => {
    switch (menu) {
      case "Threads": return <History data={data} choose={select} />;
      case "Permissions": return (["Auto", "Manual", "Unattended"] as const).map((m) =>
        <button key={m} disabled={m === "Unattended" && running} aria-pressed={m === mode} onClick={() => { setMode(m); show(); }}><Icon name={m === "Auto" ? "fast" : m === "Unattended" ? "clock" : "hand"} />{m}{m === mode && <Icon name="check" />}</button>);
      case "Agent": return <>
        {data.agents.map((a) => <button key={a.id} disabled={a.offline} aria-pressed={a === who} onClick={() => {
          setAgent(a.id);
          if (t.post && a !== who) select();
          show();
        }}><Icon name="code" /><span className="clip">{a.name} @ {a.machine}</span>{a.offline ? "Offline" : a === who ? <Icon name="check" /> : null}</button>)}
        {!data.agents.length && <p>No Claude or Codex agents.</p>}
      </>;
      case "Shortcuts": return shortcuts.map((s) => <button key={s} onClick={() => fill(s)}>{s}</button>);
      case "Tabs": return <>
        {context.map((tab) => <div key={tab.id} className="row">
          <button onClick={() => { if (tabs.member(tab)) focus(tab.id!); show(); }}><span className="dot" /><span className="clip">{tabName(tab)}</span></button>
          <Small name="close" label={"Unshare " + tabName(tab)} onClick={() => void remove(tab).catch(fail)} />
        </div>)}
        {context.length > 0 && others.length > 0 && <hr />}
        {others.map((tab) => <button key={tab.id} disabled={adding} onClick={() => void add(tab)}><Icon name={needsCopy(tab) ? "tabs" : "plus"} /><span className="clip">{tabName(tab)}</span>{needsCopy(tab) && <span className="count">Share copy</span>}</button>)}
        {!context.length && !others.length && <p>No web tabs.</p>}
      </>;
      case "Frames": return <>
        {frames.map((f, i) => <button key={f.frame} disabled={adding || !canPoint || frameTab?.id !== current?.id || frameTab?.url !== current?.url} onClick={() => void add(frameTab!, "point", f)}>
          <Icon name="frame" /><span className="clip">{f.site}</span><span className="count">Frame {i + 1}</span>
        </button>)}
        {!frames.length && <p>No web frames.</p>}
      </>;
      case "Account": return <>
        <button onClick={() => book.show(t.post)}><Icon name="open" />@{data.username}<span className="clip">{new URL(book.origin).host}</span></button>
        <button onClick={() => disconnect()}>Disconnect</button>
      </>;
      case "Add context": return <>
        <button onClick={() => show("Tabs")}><Icon name="tabs" />Tabs<span className="count">{context.length}</span></button>
        <button disabled={!canPoint} onClick={() => void add(current!, "point")}><Icon name="target" />Point to page</button>
        <button disabled={!canPoint} onClick={() => void add(current!, "frames")}><Icon name="frame" />Point in frame</button>
        <button disabled={!canPoint} onClick={() => void add(current!, "screenshot")}><Icon name="camera" />Screenshot</button>
        <button onClick={() => show("Shortcuts")}><Icon name="slash" />Shortcuts</button>
        <hr />
        <button onClick={() => show("Account")}><Icon name="screen" />Account</button>
      </>;
    }
  };
  const feed = [
    ...t.messages.map((m) => ({ at: m.at, key: m.id, step: false, item: m.from === "human" ? <div className="user">{m.text}</div> : <Answer text={m.text} name={who?.name || "Agent"} /> })),
    ...events.map((e, i) => ({ at: e.at, key: "event" + i, step: true, item: <button className="event" disabled={!e.tab || !shared.some((s) => s.id === e.tab)} onClick={() => focus(e.tab!)}>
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

  return <main>
    <div className="chat" ref={chat} tabIndex={0} aria-label="Conversation" onScroll={(e) => {
      const el = e.currentTarget;
      bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    }}>
      {t.post && <button className="thread" onClick={() => book.show(t.post)}><span className="clip">{title || "Thread"}</span><Icon name="open" /></button>}
      {t.hasMore && <button className="earlier" onClick={() => { oldHeight.current = chat.current!.scrollHeight; void t.more().catch(fail); }}>Earlier messages</button>}
      {!plan && !run?.active && !t.post && !t.opening && <div className="empty">
        <h1>{context.length === 1 ? new URL(context[0].url!).hostname : context.length ? context.length + " tabs" : "New thread"}</h1>
        {!context.length && current && needsCopy(current) && <button className="outline copy" disabled={adding} onClick={() => void add(current)}><Icon name="tabs" />Share copy<span className="clip">{tabName(current)}</span></button>}
        {context.length > 0 && shortcuts.filter((_, i) => i !== 1 || context.length > 1).map((s) => <button key={s} className="outline" onClick={() => fill(s)}>{s}</button>)}
      </div>}
      {t.opening && <div className="user">{t.opening}</div>}
      {entries}
      {plan && <div className="user">{plan.text}</div>}
      {t.current?.failed && <div role="alert">{t.current.failed.error}</div>}
      {(t.opening || (running && !t.question && !t.review)) && <div className="progress" role="status"><span className="dot" /><span className="clip">{t.opening || (run?.active && !run.post) ? "Starting…" : t.step?.title || t.current?.doing || "Working…"}</span></div>}
    </div>
    <footer>
      {error && <div className="error" role="alert"><span>{error}</span><Small name="close" label="Dismiss" onClick={() => setError("")} /></div>}
      {!who && <button className="outline" onClick={() => book.show()}>Add an agent<Icon name="open" /></button>}
      {who?.offline && !error && <div role="status">{who.machine} is offline.</div>}
      {preview ? <ScreenshotReview source={preview} tabs={tabs} attach finish={(image) => {
        if (image) tabs.attachment = { tab: preview, image };
        else if (tabs.attachment?.tab === preview) tabs.attachment = undefined;
        setPreview(undefined);
      }} /> : t.review?.preview ? <ScreenshotReview source={t.review.preview} tabs={tabs} finish={(image) => t.review?.decide(!!image, image)} /> :
        t.review ? <Approval key={t.review.verb} review={t.review} focus={focus} /> :
        t.question ? <QuestionBox key={t.question.id} question={t.question} book={book} fail={fail} /> : null}
      {picking && <div className="row picking"><Icon name="target" />Choose an element<Small name="close" label="Stop picking" onClick={() => void tabs.cancel()} /></div>}
      {run?.active ? <RunBar run={run} fail={fail} /> : plan ?
        <ConfirmRun pages={plan.pages} agent={plan.agent.name + " @ " + plan.agent.machine} attached={!!tabs.attachment} frame={selected?.tab.frame?.url} pending={adding} close={() => setPlan(undefined)} start={() => void startRun()} /> :
      <div className="composer">
        <div className="chips">
          {!!context.length && <div className="chip">
            <button onClick={() => show("Tabs")}><Icon name="tabs" /><span className="clip">{context.length > 1 ? context.length + " tabs" : tabName(context[0])}</span></button>
            {context.length === 1 && <Small name="close" label="Unshare tab" onClick={() => void remove(context[0]).catch(fail)} />}
          </div>}
          {tabs.attachment && <div className="chip">
            <button disabled={running} onClick={() => setPreview(tabs.attachment!.tab)}><Icon name="camera" />Screenshot</button>
            <Small name="close" label="Remove screenshot" onClick={() => { tabs.attachment = undefined; changed(); }} /></div>}
          {selected && <div className="chip"><button onClick={() => focus(selected.tab.tab)}><Icon name="target" /><span className="clip">{selected.target.label}</span></button>
            <Small name="close" label="Remove selection" onClick={() => { tabs.selected = undefined; changed(); }} /></div>}
        </div>
        <textarea ref={input} rows={2} placeholder="Ask about the page" aria-label="Message" disabled={t.sending || picking} value={t.draft} maxLength={t.post ? 12000 : 8000}
          onChange={(e) => { t.setDraft(e.target.value); if (e.target.value === "/") show("Shortcuts"); else if (menu === "Shortcuts") show(); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <div className="tools">
          <Small name="plus" label="Add context" disabled={!!preview || picking || adding} onClick={() => show("Add context")} />
          <button aria-label="Permissions" disabled={!!t.review || t.sending || adding || !!preview} onClick={() => show("Permissions")}><Icon name={mode === "Auto" ? "fast" : mode === "Unattended" ? "clock" : "hand"} />{mode}</button>
          <button aria-label="Agent" className="agent" disabled={running || t.sending || adding || !!preview} onClick={() => show("Agent")}><span className="clip">{who?.name || "Agent"}</span><Icon name="down" /></button>
          {running && <button className="halt" title="Stop" aria-label="Stop" disabled={t.stopping} onClick={() => void t.stop()}><Icon name="stop" /></button>}
          {(!running || canSend) && <button className="send" title="Send" aria-label="Send" disabled={!canSend} onClick={send}><Icon name="send" /></button>}
        </div>
      </div>}
    </footer>
    {menu && <div ref={popup} className={"popup " + (menu === "Threads" ? "top" : "")} role="dialog" aria-label={menu}>
      <div className="row heading">{menu}<Small name="close" label="Close" onClick={() => show()} /></div>
      {popupBody()}
    </div>}
  </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
