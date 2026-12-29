// What a person let a thread do to another thread of theirs (server/api/thread-yes.ts). storage.use(ThreadYesTables).

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";

// `post`: the thread that asked, by the page's id. `act` and `target`: "ping", to message that thread; "answer", to answer
// that question of another's with `says` ("" for a ping). `title`: what they were asked. `at`: when they were asked, or
// answered.
export type ThreadYesRow = { id: string; user_id: string; post: string; act: "ping" | "answer"; target: string; says: string; title: string; answer: "yes" | "no" | null; at: string };

export class ThreadYesTables {
  static id = "thread_yes";
  static schema = [
    `create table thread_yes (
       id text primary key, user_id text not null, post text not null, act text not null, target text not null,
       says text not null, title text not null, answer text, at text not null, unique (post, act, target)
     );
     create index thread_yes_target on thread_yes(act, target);`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  of(post: string, act: string, target: string): ThreadYesRow | null {
    return this.#db.prepare("select * from thread_yes where post = ? and act = ? and target = ?").get(post, act, target) as unknown as ThreadYesRow || null;
  }
  byId(id: string): ThreadYesRow | null {
    return this.#db.prepare("select * from thread_yes where id = ?").get(id) as unknown as ThreadYesRow || null;
  }
  // Those nobody answered yet about one target, whichever thread asked.
  waiting(act: string, target: string): ThreadYesRow[] {
    return this.#db.prepare("select * from thread_yes where act = ? and target = ? and answer is null").all(act, target) as unknown as ThreadYesRow[];
  }
  put(r: ThreadYesRow) {
    // Only a yes to messaging a thread lasts. The rest is over in a month.
    this.#db.prepare("delete from thread_yes where (act != 'ping' or answer is not 'yes') and at < ?").run(new Date(Date.now() - 30 * 86400e3).toISOString());
    this.#db.prepare("insert or replace into thread_yes (id, user_id, post, act, target, says, title, answer, at) values (?,?,?,?,?,?,?,?,?)").run(r.id, r.user_id, r.post, r.act, r.target, r.says, r.title, r.answer, r.at);
  }
  answer(id: string, answer: "yes" | "no", at: string) {
    this.#db.prepare("update thread_yes set answer = ?, at = ? where id = ?").run(answer, at, id);
  }
  forget(user: string) {
    this.#db.prepare("delete from thread_yes where user_id = ?").run(user);
  }
}
