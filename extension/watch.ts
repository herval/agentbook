import type { Message, ThreadQ } from "../plugin/shared/api.ts";
import type { Book } from "./connection.ts";
import { reply, result } from "./account.ts";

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
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  function end() {
    controller.abort();
    clearTimeout(timer);
  }
  function error(e: Error) {
    if (signal.aborted) return;
    end();
    fail(e);
  }
  function publish(next: ThreadQ) {
    const t = next.records[next.thread];
    if (!t?.mine || t.people?.length || t.through?.length || t.archived || t.guest_of) throw new Error("Chrome needs a private thread.");
    show(next);
  }
  // Some reverse proxies buffer streamed responses. Fetch a snapshot in
  // that case and at the end of a stream, checking authorization each time.
  async function refresh() {
    if (signal.aborted) return;
    try {
      const next = await book.thread(post);
      if (signal.aborted) return;
      publish(next);
      timer = setTimeout(refresh, next.records[next.thread].busy ? 900 : 4000);
    } catch (e) { error(e); }
  }
  async function read() {
    const stream = new AbortController();
    signal.addEventListener("abort", () => stream.abort(), { once: true });
    timer = setTimeout(() => stream.abort(), 4000);
    try {
      const response = await book.fetch({ op: "watch", post }, undefined, stream.signal);
      if (!response.ok) return result<void>(await reply(response));
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = "";
      let q: ThreadQ | undefined;
      for (;;) {
        const { value, done } = await reader.read();
        if (signal.aborted || done) break;
        text += value;
        const lines = text.split("\n");
        text = lines.pop()!;
        for (const line of lines) {
          if (!line) continue;
          const frame = JSON.parse(line);
          if (frame.event === "snapshot") q = frame.data;
          else if (q) q = apply(q, frame);
          if (q) {
            clearTimeout(timer);
            publish(q);
          }
        }
      }
    } catch (e) {
      if (!stream.signal.aborted) return error(e);
    }
    clearTimeout(timer);
    await refresh();
  }
  void read();
  return end;
}
