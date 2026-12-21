import type { Message, ThreadQ } from "../plugin/shared/api.ts";
import type { Book } from "./connection.ts";

type Frame = {
  event: "hello" | "put" | "del" | "messages" | "live";
  data: { thread?: string; records?: ThreadQ["records"]; keys?: string[]; put?: Message[]; del?: string[]; live?: ThreadQ["live"] | string };
};

// The same record and message deltas as the thread screen, without the
// workbench's steps, files and shell output.
function apply(q: ThreadQ, { event, data }: Frame): ThreadQ {
  if (event === "del" && data.keys?.includes(q.thread)) throw new Error("Thread unavailable.");
  const updated = data.records?.[q.thread];
  if (event === "put" && updated) return { ...q, records: { ...q.records, [q.thread]: updated } };
  if (data.thread !== q.records[q.thread].id) return q;
  if (event === "live") return { ...q, live: data.live as ThreadQ["live"] };
  if (event !== "messages") return q;
  const records = { ...q.records };
  for (const id of data.del || []) delete records[`message:${id}`];
  const messages = q.messages.filter((key) => records[key]);
  for (const m of data.put || []) {
    const key = `message:${m.id}` as const;
    if (!records[key]) messages.push(key);
    records[key] = m;
  }
  return { ...q, records, messages };
}

export function watchThread(book: Book, post: string, show: (q: ThreadQ) => void, fail: (e: Error) => void) {
  const port = chrome.tabs.connect(book.tab, { name: book.origin, documentId: book.documentId });
  let q: ThreadQ | undefined;
  let closed = false, polling = false;
  const held: Frame[] = [];
  let timer = setTimeout(fallback, 3000);
  function end() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    port.disconnect();
  }
  function error(e: Error) {
    if (closed) return;
    end();
    fail(e);
  }
  function publish(next: ThreadQ) {
    const t = next.records[next.thread];
    if (!t?.mine || t.people?.length || t.through?.length || t.archived || t.guest_of) throw new Error("Chrome needs a private thread.");
    q = next;
    show(q);
  }
  // A proxy that doesn't forward WebSockets can still show the conversation.
  async function fallback() {
    if (closed || polling) return;
    polling = true;
    port.disconnect();
    clearTimeout(timer);
    async function refresh() {
      try {
        const next = await book.thread(post);
        if (closed) return;
        publish(next);
        timer = setTimeout(refresh, next.records[next.thread].busy ? 1200 : 5000);
      } catch (e) { error(e); }
    }
    await refresh();
  }
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    void fallback();
  });
  port.onMessage.addListener(async (frame: Frame) => {
    if (closed || polling) return;
    try {
      if (frame.event === "hello") {
        let next = await book.thread(post, undefined, String(frame.data.live));
        if (closed || polling) return;
        if (!next.watching) return void fallback();
        clearTimeout(timer);
        for (const change of held.splice(0)) next = apply(next, change);
        publish(next);
      } else if (q) publish(apply(q, frame));
      else held.push(frame);
    } catch (e) { error(e); }
  });
  return end;
}
