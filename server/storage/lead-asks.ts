// What a thread that leads by a goal asked its person before it did it, and its plans (server/api/lead-asks.ts).
// storage.use(LeadAskTables).

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";

// `lead` and `goal`: whose goal it's for, by the page's id of its thread, and when that goal was set, which is also which
// goal it is. `post`: the thread that asked: another one while a fallback goes on with the goal. `said`: what the person
// was shown. `at`: when they were asked, or answered.
interface Asked {
  id: string;
  user_id: string;
  lead: string;
  goal: string;
  post: string;
  said: string;
  at: string;
}
// `answer`: "yes" for that act on that `target`, "goal" for every such act until the goal is over. `used`: whether a yes
// that's for once has been.
export interface LeadAskRow extends Asked {
  act: string;
  target: string;
  answer: "yes" | "goal" | "no" | null;
  used: number;
}
// `steps`: its steps (GoalStep), as JSON, each with the launch it was last started with.
export interface LeadPlanRow extends Asked {
  steps: string;
  answer: "yes" | "no" | null;
}

export class LeadAskTables {
  static id = "lead_asks";
  static schema = [
    `create table lead_asks (
       id text primary key, user_id text not null, lead text not null, goal text not null, post text not null, act text not null,
       target text not null, said text not null, answer text, used integer not null default 0, at text not null,
       unique (lead, goal, act, target)
     );
     create table lead_plans (
       id text primary key, user_id text not null, lead text not null, goal text not null, post text not null, steps text not null,
       said text not null, answer text, at text not null
     );
     create index lead_plans_goal on lead_plans(lead, goal, at);`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  of(lead: string, goal: string, act: string, target: string): LeadAskRow | null {
    return this.#db.prepare("select * from lead_asks where lead = ? and goal = ? and act = ? and target = ?").get(lead, goal, act, target) as unknown as LeadAskRow || null;
  }
  byId(id: string): LeadAskRow | null {
    return this.#db.prepare("select * from lead_asks where id = ?").get(id) as unknown as LeadAskRow || null;
  }
  // Whether the person allowed every such act for the goal.
  every(user: string, lead: string, goal: string, act: string): boolean {
    return !!this.#db.prepare("select 1 from lead_asks where user_id = ? and lead = ? and goal = ? and act = ? and answer = 'goal'").get(user, lead, goal, act);
  }
  put(r: LeadAskRow) {
    this.#db.prepare("insert or replace into lead_asks (id, user_id, lead, goal, post, act, target, said, answer, used, at) values (?,?,?,?,?,?,?,?,?,?,?)").run(r.id, r.user_id, r.lead, r.goal, r.post, r.act, r.target, r.said, r.answer, r.used, r.at);
  }
  answer(id: string, answer: "yes" | "goal" | "no", at: string) {
    this.#db.prepare("update lead_asks set answer = ?, at = ? where id = ?").run(answer, at, id);
  }
  use(id: string, used = true) {
    this.#db.prepare("update lead_asks set used = ? where id = ?").run(used ? 1 : 0, id);
  }

  // A goal's plans, oldest first.
  plans(lead: string, goal: string): LeadPlanRow[] {
    return this.#db.prepare("select * from lead_plans where lead = ? and goal = ? order by at, id").all(lead, goal) as unknown as LeadPlanRow[];
  }
  plan(id: string): LeadPlanRow | null {
    return this.#db.prepare("select * from lead_plans where id = ?").get(id) as unknown as LeadPlanRow || null;
  }
  putPlan(r: LeadPlanRow) {
    this.#db.prepare("insert or replace into lead_plans (id, user_id, lead, goal, post, steps, said, answer, at) values (?,?,?,?,?,?,?,?,?)").run(r.id, r.user_id, r.lead, r.goal, r.post, r.steps, r.said, r.answer, r.at);
  }
  answerPlan(id: string, answer: "yes" | "no", at: string) {
    this.#db.prepare("update lead_plans set answer = ?, at = ? where id = ?").run(answer, at, id);
  }
  setSteps(id: string, steps: string) {
    this.#db.prepare("update lead_plans set steps = ? where id = ?").run(steps, id);
  }

  // What's older than any goal still going that asked it.
  tidy(before: string) {
    for (const t of ["lead_asks", "lead_plans"]) this.#db.prepare(`delete from ${t} where at < ?`).run(before);
  }
  forget(user: string) {
    for (const t of ["lead_asks", "lead_plans"]) this.#db.prepare(`delete from ${t} where user_id = ?`).run(user);
  }
}
