import { useEffect, useRef, useState } from "react";
import type { Message, ThreadQ } from "../plugin/shared/api.ts";
import type { ChromeStart } from "../plugin/shared/chrome.ts";
import type { Tabs } from "./tabs.ts";
import { away } from "./connection.ts";
import type { Book } from "./connection.ts";
import { useDraft } from "../web/lib/hooks.ts";
import { listen } from "./actions.ts";
import { useShown } from "./use-tabs.ts";
import { watchThread } from "./watch.ts";
import type { Activity, Mode, Review } from "./actions.ts";

export function useThread(book: Book, tabs: Tabs, initial: string | undefined, mode: Mode, onError: (e: Error) => void) {
  const [post, setPost] = useState(initial);
  const [thread, setThread] = useState<ThreadQ>();
  const [older, setOlder] = useState<Message[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [events, setEvents] = useState<Activity[]>([]);
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState("");
  // The box's text and files, kept for each thread (web/lib/hooks.ts, web/components/thread/staged.tsx).
  const box = book.id + ":" + (post || "new");
  const [draft, setDraft] = useDraft(box);
  const [live, setLive] = useState(false);
  const [stopping, setStopping] = useState(false);
  // Why the thread stands still: the hub can't be reached just now.
  const [lost, setLost] = useState("");
  const permission = useRef(mode);
  permission.current = mode;
  const report = useRef(onError);
  report.current = onError;
  const disposed = useRef(false);
  const close = useRef<() => void>(undefined);
  const behind = useRef<string | null>(null);
  const sent = useRef<{ after: string; began: number }>(undefined);
  const current = thread?.records[thread.thread];
  const recent = thread?.messages.map((key) => thread.records[key]) || [];
  const messages = [...older.filter((m) => !thread?.records[`message:${m.id}`]), ...recent];
  const busy = !!(current?.busy || current?.effective === "working");
  const question = current?.questions?.find((q) => !q.answered);

  function release() {
    close.current?.();
    close.current = undefined;
    tabs.stop();
    sent.current = undefined;
    setLive(false);
  }

  function attach(id: string) {
    if (disposed.current) return;
    setPost(id);
    setLive(true);
    sent.current = { after: recent.at(-1)?.id || "", began: Date.now() };
    if (close.current) return;
    close.current = listen({
      book, tabs, post: id, mode: () => permission.current, review: setReview,
      log: (e) => setEvents((all) => [...all.slice(-99), e]),
      fail: (e) => { release(); report.current(away(e) ? new Error("Browser disconnected: couldn't reach " + new URL(book.origin).host + ".") : e); },
    });
  }

  useEffect(() => {
    function leave() {
      disposed.current = true;
      release();
    }
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  // The tab went to another window. The person let the agent into the tabs of the one before.
  const from = useRef(tabs);
  useEffect(() => {
    if (from.current === tabs) return;
    from.current = tabs;
    if (!live) return;
    release();
    report.current(new Error("Browser disconnected: the tab moved to another window."));
  }, [tabs]);

  // Behind another tab, only a thread at work in the browser is followed: its turn's end is the browser's too.
  const shown = useShown();
  const follow = shown || live;
  useEffect(() => {
    if (!post || !follow) return;
    return watchThread(book, post, (q) => {
      setThread(q);
      setLost("");
    }, (e) => {
      setLost("");
      release();
      report.current(e);
    }, shown, (e) => setLost(e.message));
  }, [book, post, follow, shown]);

  useEffect(() => {
    const turn = sent.current;
    if (!turn || !current || busy || sending || question) return;
    const last = recent.at(-1);
    if ((last?.from === "agent" && last.id !== turn.after) || current.failed) {
      release();
      return;
    }
    const timer = setTimeout(release, Math.max(0, 120_000 - (Date.now() - turn.began)));
    return () => clearTimeout(timer);
  }, [thread, live, sending]);

  async function more() {
    const before = behind.current || thread?.older;
    if (!before || !post) return;
    const result = await book.thread(post, before);
    behind.current = result.older || "";
    setOlder((xs) => [...result.messages.map((key) => result.records[key]), ...xs]);
  }

  // `sent` runs once the hub has the message: until then the text and its files stay in the box.
  async function send(agent: string, files: File[], how: ChromeStart | undefined, sent: () => void) {
    const text = draft.trim();
    if (!text || !agent || sending || review || opening) return;
    setSending(true);
    try {
      const ids = files.length ? await book.upload(files) : undefined;
      if (post) {
        const r = await book.reply(post, text, ids);
        setDraft("");
        sent();
        if (r.queued && r.offline) throw new Error("Message queued. Agent offline.");
        attach(post);
        return;
      }
      const lid = await book.start(agent, text, how, ids);
      setOpening(text);
      setDraft("");
      sent();
      const id = await book.waitForThread(lid, () => !disposed.current);
      if (disposed.current) return;
      attach(id);
    } catch (e) {
      if (!disposed.current) report.current(e);
    } finally {
      setSending(false);
      setOpening("");
    }
  }

  async function stop() {
    release();
    if (!post || stopping) return;
    setStopping(true);
    try {
      await book.stop(post);
    } catch (e) {
      if (!disposed.current) report.current(e);
    } finally {
      setStopping(false);
    }
  }
  const stopNow = useRef(stop);
  stopNow.current = stop;
  useEffect(() => {
    const fromPage = (msg: { stop?: string }, sender: chrome.runtime.MessageSender) => {
      if (sender.id === chrome.runtime.id && msg?.stop === tabs.scope && sender.tab && tabs.usable(sender.tab)) void stopNow.current();
    };
    chrome.runtime.onMessage.addListener(fromPage);
    return () => chrome.runtime.onMessage.removeListener(fromPage);
  }, [tabs]);
  return { post, current, question, messages, events, review, step: thread?.live?.step, busy, live, lost, sending, opening, box, draft, setDraft, send, stop, stopping, more, hasMore: !!(behind.current ?? thread?.older) };
}
