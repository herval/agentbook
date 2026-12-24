import type { Message, ThreadQ } from "../plugin/shared/api.ts";
import type { Book } from "./connection.ts";
import { away, pause, reply, result } from "./account.ts";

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

// The stream's first frame comes with its answer: one that doesn't is held back on the way. After that the hub gives a
// sign of life every 20 seconds (server/live.ts), and one that gives none is gone without a word: either end slept.
const FIRST_MS = 4000;
const SILENT_MS = 50_000;

// `stream`: whether to keep a connection open for what changes. Over plain HTTP Chrome opens six to a hub, for every
// panel together, so one nobody sees asks now and then instead. `lost`: the hub can't be reached just now. This goes on
// asking until it answers.
export function watchThread(book: Book, post: string, show: (q: ThreadQ) => void, fail: (e: Error) => void, stream = true, lost?: (e: Error) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  let misses = 0;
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
    if (!t?.mine || t.people?.length || t.through?.length || t.guest_of) throw new Error("Chrome needs a private thread.");
    show(next);
  }
  // Some reverse proxies buffer streamed responses. Fetch a snapshot in
  // that case and at the end of a stream, checking authorization each time.
  // `streams`: they come through, so open the next once the hub answers.
  async function refresh(streams = false) {
    if (signal.aborted) return;
    let wait: number;
    try {
      const next = await book.thread(post);
      if (signal.aborted) return;
      misses = 0;
      publish(next);
      wait = !next.records[next.thread].busy ? 4000 : stream ? 900 : 2500;
    } catch (e) {
      if (signal.aborted || !away(e)) return error(e);
      lost?.(e);
      wait = Math.min(1000 * 2 ** misses++, 15_000);
    }
    void pause(wait).then(() => streams && !misses ? read() : refresh(streams));
  }
  async function read() {
    if (signal.aborted) return;
    const own = new AbortController();
    const within = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => own.abort(), ms);
    };
    let q: ThreadQ | undefined;
    within(FIRST_MS);
    try {
      const response = await book.fetch({ op: "watch", post }, undefined, AbortSignal.any([signal, own.signal]));
      if (!response.ok) return result<void>(await reply(response));
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = "";
      for (;;) {
        // One that breaks off is over, like one the hub ends.
        const { value, done } = await reader.read().catch(() => ({ value: "", done: true }));
        if (signal.aborted || done) break;
        text += value;
        const lines = text.split("\n");
        text = lines.pop()!;
        for (const line of lines) {
          if (!line) continue;
          const frame = JSON.parse(line);
          if (frame.event === "snapshot") q = frame.data;
          else if (q) q = apply(q, frame);
          if (q) publish(q);
        }
        if (q) within(SILENT_MS);
      }
    } catch (e) {
      if (!own.signal.aborted && !away(e)) return error(e);
    }
    clearTimeout(timer);
    await refresh(!!q || !own.signal.aborted);
  }
  void (stream ? read() : refresh());
  return end;
}
