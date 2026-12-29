// Which threads of a store a change touched, so what was made of the others can be kept: publicState (store.ts) goes
// through every thread a machine has, thousands, each time an open page is told of a change to one of them.
//
// Each thread has a number that goes up when an op changes anything its row shows. An op says its thread, but not that it
// changes no other: only the kinds listed here count as one thread's, each read through in its reducer. Any other kind
// counts as every thread's, so one added later is safe before anyone looks here.
//
// AGENTBOOK_CHECK_ROWS=1 (the tests set it) makes each kept row again and compares the two, so an op that changes a thread
// without saying so fails there, with the field.

import type { Logged } from "./ops.ts";

export class Touched {
  #n = 0;
  #every = 0;
  #of = new Map<string, number>();
  thread(id: string): void {
    this.#of.set(id, ++this.#n);
  }
  every(): void {
    this.#every = ++this.#n;
    this.#of.clear();
  }
  // Its number: the same as last time while nothing touched it.
  at(id: string): number {
    return this.#of.get(id) ?? this.#every;
  }
  // `op`, about to be applied.
  op(op: Pick<Logged, "t">): void {
    if (NONE.has(op.t)) return;
    const { post, files } = op as { post?: unknown; files?: unknown[] };
    // A message's files join its thread from wherever they were.
    if (ONE.has(op.t) && typeof post === "string" && !files?.length) this.thread(post);
    else this.every();
  }
}

// What changes its own thread's row and no other's: its record, and its own messages and questions. Not session.hello,
// session.fold and the starts (launch.*), which move things from one thread to another.
const ONE = new Set<string>([
  "session.status", "session.gone", "session.sleep", "session.post", "session.update", "session.pr", "session.attach",
  "session.shape", "session.run", "session.flag", "session.off", "session.group", "session.wip", "session.paged",
  "session.when", "session.visibility", "session.where", "session.landed", "session.skills", "session.mcps",
  "session.paused", "session.from", "session.pipeline", "session.model", "session.mode", "session.effort",
  "session.fallback", "session.snapshot",
  "message.add", "message.release", "message.text", "message.drop", "message.fail", "message.retry",
  "question.ask", "file.add",
]);
// What changes no thread: kept in the log for the server only, or in what waits to be delivered.
const NONE = new Set<string>(["post.steps", "post.images", "post.picture", "post.changes", "post.spent", "machine.audit", "outbox.ack"]);

export const CHECK_ROWS = process.env.AGENTBOOK_CHECK_ROWS === "1";
// Fails when what was kept isn't what would be made now, with the first field that differs.
export function checkKept(what: string, kept: unknown, made: unknown): void {
  if (JSON.stringify(kept) === JSON.stringify(made)) return;
  const [a, b] = [kept, made] as Record<string, unknown>[];
  const k = a && b && typeof a === "object" ? [...new Set([...Object.keys(a), ...Object.keys(b)])].find((x) => JSON.stringify(a[x]) !== JSON.stringify(b[x])) : null;
  throw new Error(`${what} was kept but changed${k ? `: ${k} ${JSON.stringify(a[k])?.slice(0, 300)} is now ${JSON.stringify(b[k])?.slice(0, 300)}` : " (its fields' order)"}`);
}
