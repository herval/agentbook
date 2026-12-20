import { useEffect, useRef, useState } from "react";
import type { Message, ThreadQ } from "../plugin/shared/api.ts";
import type { SharedTabs } from "./tabs.ts";
import { grant, pause } from "./connection.ts";
import type { Book } from "./connection.ts";
import { listen } from "./actions.ts";
import { watchThread } from "./watch.ts";
import type { Activity, Mode, Review } from "./actions.ts";

export function useThread(book: Book, tabs: SharedTabs, initial: string | undefined, mode: Mode, onError: (e: Error) => void) {
  const [post, setPost] = useState(initial);
  const [thread, setThread] = useState<ThreadQ>();
  const [older, setOlder] = useState<Message[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [events, setEvents] = useState<Activity[]>([]);
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState("");
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState(false);
  const [stopping, setStopping] = useState(false);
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

  function release(finished = false) {
    close.current?.();
    close.current = undefined;
    tabs.stop(finished);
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
      fail: (e) => { release(); report.current(e); },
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

  useEffect(() => {
    if (!post) return;
    return watchThread(book, post, setThread, (e) => {
      release();
      report.current(e);
    });
  }, [book, post]);

  useEffect(() => {
    const turn = sent.current;
    if (!turn || !current || busy || sending || question) return;
    const last = recent.at(-1);
    if ((last?.from === "agent" && last.id !== turn.after) || current.failed) {
      release(!current.failed);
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

  async function send(agent: string, suggested?: chrome.tabs.Tab) {
    const text = draft.trim();
    if (!text || !agent || sending || review || opening) return;
    setSending(true);
    try {
      if (suggested) {
        if (!await grant(suggested.url!)) throw new Error("Chrome denied site access.");
        await tabs.add(suggested);
      }
      if (disposed.current) return;
      if (post) {
        const r = await book.reply(post, text);
        if (r.queued && r.offline) throw new Error("Message queued. Agent offline.");
        attach(post);
        setDraft("");
        return;
      }
      const lid = await book.start(agent, text);
      setOpening(text);
      setDraft("");
      for (let i = 0; !disposed.current && i < 120; i++) {
        const launch = await book.launch(lid);
        if (launch.error) throw new Error(launch.error);
        if (launch.post) {
          await tabs.bind(book.user!, launch.post);
          attach(launch.post);
          return;
        }
        if (launch.waiting) throw new Error("Thread queued. " + launch.waiting + " is offline.");
        await pause(i < 10 ? 300 : 1000);
      }
      if (!disposed.current) throw new Error("Thread launch pending. Check Threads.");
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
      report.current(e);
    } finally {
      setStopping(false);
    }
  }
  const stopNow = useRef(stop);
  stopNow.current = stop;
  useEffect(() => {
    const fromPage = (msg: { stop?: string }, sender: chrome.runtime.MessageSender) => {
      if (sender.id === chrome.runtime.id && msg?.stop === tabs.scope && sender.tab && tabs.member(sender.tab)) void stopNow.current();
    };
    chrome.runtime.onMessage.addListener(fromPage);
    return () => chrome.runtime.onMessage.removeListener(fromPage);
  }, [tabs]);
  return { post, current, question, messages, events, review, step: thread?.live?.step, busy, live, sending, opening, draft, setDraft, send, stop, stopping, more, hasMore: !!(behind.current ?? thread?.older) };
}
