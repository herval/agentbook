import { setAgentOn } from "../agents-on.ts";
import { taskNews } from "../groups.ts";
import { roleKept, roleOf } from "../roles.ts";
import { storedLevel } from "../visibility.ts";
import type { Logged, TaskOp, WorkspaceOp } from "../ops.ts";
import type { Iso, State, Task, TaskPage, TaskPost } from "../types.ts";
import { tick } from "./common.ts";

// A task's posts: any number of them, and a post can be on any number of tasks. Each link says when it was made
// and how: "sent" (the task went to the post's agent), "you" (linked from the page) or "agent" (from its post); and,
// from the page, who (`user`, an account's id: someone on a task shared with them).
export const linkPost = (t: Task, post: string | null | undefined, at: Iso, by: TaskPost["by"], user?: string | null): void => {
  if (post && !t.posts.some((e) => e.post === post)) t.posts.push({ post, at, by, ...(user ? { user } : {}) });
};

// A task's pages, as many as its threads: { page, at, by } each, `by` "you" or "agent" (a page's checklist an agent
// wrote). One from when a task had one `page` gets it as its first.
const taskPages = (t: Task): TaskPage[] => {
  if (!Array.isArray(t.pages)) t.pages = t.page ? [{ page: t.page, at: t.at, by: t.from ? "agent" : "you" }] : [];
  delete t.page;
  return t.pages;
};
const linkPage = (t: Task, page: string | null | undefined, at: Iso, by: TaskPage["by"]): void => {
  if (page && !taskPages(t).some((e) => e.page === page)) t.pages.push({ page, at, by });
};

export function applyWorkspace(state: State, op: WorkspaceOp, now: Iso): void {
  switch (op.t) {
    case "workspace.add": {
      // A repo (`repo`: its repoKey, `url`: what clones it) or a folder on a machine, or a repo with the
      // folders it's checked out in that a machine wouldn't find by itself. (An older one's `wip`, what its WIP
      // showed, its branches or its pull requests, is gone: it shows both.)
      const sync = op.sync_issues === "off" || op.sync_issues === "assigned" || op.sync_issues === "all" ? op.sync_issues : undefined;
      state.workspaces[op.wid] = { id: op.wid, name: op.name, repo: op.repo || null, url: op.url || null, folders: op.folders || [], owner: op.owner || null, created: now, ...(storedLevel(op.visibility) === "public" ? { visibility: "public" as const } : {}), ...(sync ? { sync_issues: sync } : {}) };
      break;
    }
    case "workspace.visibility": {
      // Who saw a workspace, or with `branch`, one of its worktrees, from when things were public or private: kept as it
      // was said, and read by nothing.
      const w = state.workspaces[op.wid];
      if (!w) break;
      const level = storedLevel(op.visibility);
      if (op.branch) {
        const kept = { ...(w.worktrees || {}) };
        if (level) kept[op.branch] = level;
        else delete kept[op.branch];
        if (Object.keys(kept).length) w.worktrees = kept;
        else delete w.worktrees;
      } else if (level === "private") delete w.visibility;
      else if (level) w.visibility = level;
      break;
    }
    case "workspace.update": {
      const w = state.workspaces[op.wid];
      if (!w) break;
      if (op.name) w.name = op.name;
      if (op.folders) w.folders = op.folders;
      // Kept out of agent search.
      if (op.search_off === true) w.search_off = true;
      else if (op.search_off === false) delete w.search_off;
      // Its main branch kept up to date, or not.
      if (op.main_off === true) w.main_off = true;
      else if (op.main_off === false) delete w.main_off;
      if (op.sync_issues === "off" || op.sync_issues === "assigned" || op.sync_issues === "all") w.sync_issues = op.sync_issues;
      else if (op.sync_issues === null) delete w.sync_issues;
      break;
    }
    case "workspace.remove": {
      delete state.workspaces[op.wid];
      break;
    }
  }
}

// Given to the person it's for: by the thread that booked it (`lead`), or by its owner, who gives themselves nothing.
function give(t: Task, lead: string | null | undefined, at: Iso): void {
  if (t.for && (lead || t.for !== t.owner)) t.given = { to: t.for, at, ...(lead ? { post: lead } : {}) };
  else delete t.given;
}

export function applyTask(state: State, op: Logged<TaskOp>, now: Iso): void {
  switch (op.t) {
    case "task.add": {
      // One of your own tasks. `rank` orders your list, lowest first. Undoing a delete adds it back as it was.
      // `workspace` and `agent` are where and who it's for, and `run` how that agent starts on it: sending it picks
      // them in the composer. `source`: the issue a connector brought it in from (connectors.ts). `posts`: the posts linked to it (linkPost). `from`:
      // the post of the agent that left it for you (ab_todo). One moved from before to-dos were tasks keeps
      // when it was `added` and done. `pages`: the pages it's on, as your page names them, any number, each
      // { page, at, by } (a page's checklist is its tasks; `page`, one, from before); `group`: the group it's in.
      // `text` is its title, one short line, and `note` its body, on why or how (titled() in text.ts). `answers`: the
      // buttons an agent's to-do offers (ab_todo), each a label and what pressing it sends as your message. `scope: "thread"`: a to-do its thread keeps for you, on that
      // thread and not on your Tasks, until task.scope moves it there; `later`: an agent's
      // to-do put on your Tasks on purpose (ab_todo's later, or moved there from its thread), which stays there. `for`: the
      // person it's for, instead of an agent; `day`: what it's booked for; `lead`: the thread that booked it.
      state.tasks[op.tid] = { id: op.tid, owner: op.owner, text: op.text, workspace: op.workspace || null, agent: (!op.for && op.agent) || null, ...(!op.for && op.agent && op.run ? { run: op.run } : {}), ...(op.for ? { for: op.for } : {}), ...(op.day ? { day: op.day } : {}), ...(op.lead ? { lead: op.lead } : {}), rank: op.rank ?? 0, at: op.added || now, done: !!op.done, done_at: op.done ? op.done_at || now : null, sent: op.sent || [], posts: [...(op.posts || [])], ...(op.from ? { from: op.from } : {}), ...(op.source ? { source: op.source } : {}), ...(Array.isArray(op.answers) && op.answers.length ? { answers: op.answers } : {}), pages: [], ...(op.group ? { group: op.group } : {}), ...(op.note ? { note: op.note } : {}), ...(op.scope === "thread" ? { scope: "thread" } : {}), ...(op.later && op.scope !== "thread" ? { later: true } : {}) };
      give(state.tasks[op.tid], op.lead, state.tasks[op.tid].at);
      for (const e of state.tasks[op.tid].sent) linkPost(state.tasks[op.tid], e.post, e.at, "sent");
      for (const e of [...(op.pages || []), ...(op.page ? [op.page] : [])]) {
        const p: Partial<TaskPage> = typeof e === "string" ? { page: e } : e;
        linkPage(state.tasks[op.tid], p?.page, p?.at || now, p?.by || (op.from ? "agent" : "you"));
      }
      // In a group, its posts hear of it (not when Undo puts one back, nor a thread's own to-do).
      if (!op.done && !op.sent?.length && !op.scope) taskNews(state, state.tasks[op.tid], "added", op, now);
      break;
    }
    // A to-do onto its thread (scope "thread"), or onto your Tasks (scope null) from its thread.
    case "task.scope": {
      const t = state.tasks[op.tid];
      if (!t) break;
      // On its thread, it's in no group (the group's threads don't hear of it); on your Tasks, it stays there.
      if (op.scope === "thread") {
        t.scope = "thread";
        delete t.group;
        delete t.later;
      } else {
        delete t.scope;
        t.later = true;
      }
      break;
    }
    case "task.edit": {
      const t = state.tasks[op.tid];
      if (!t) break;
      if (op.text) t.text = op.text;
      if (op.workspace !== undefined) t.workspace = op.workspace;
      // Another agent starts its own way, unless that's said with it.
      if (op.agent !== undefined && (op.agent || null) !== (t.agent || null)) delete t.run;
      if (op.agent !== undefined) t.agent = op.agent;
      if (op.run !== undefined) {
        if (op.run && t.agent) t.run = op.run;
        else delete t.run;
      }
      // For an agent or for a person, never both. Another day, and another person, is one more to tell.
      const was = { for: t.for || null, day: t.day || null };
      if (op.for) {
        Object.assign(t, { for: op.for, agent: null });
        delete t.run;
      } else if (op.for === null || op.agent) delete t.for;
      if (op.day) t.day = op.day;
      else if (op.day === null) delete t.day;
      if (was.for !== (t.for || null) || was.day !== (t.day || null)) delete t.told;
      if (was.for !== (t.for || null)) give(t, op.lead, now);
      // An agent its person picks isn't its lead's pick any more.
      if (op.lead) t.lead = op.lead;
      else if (op.agent) delete t.lead;
      // From before a task had pages: the one it's on now.
      if (op.page !== undefined) {
        t.pages = op.page ? [{ page: op.page, at: now, by: "you" }] : [];
        delete t.page;
      }
      const moved = op.group !== undefined && (op.group || null) !== (t.group || null);
      if (moved) t.group = op.group || null;
      if (!t.done && (moved || op.what)) taskNews(state, t, moved ? "added" : "booked", op, now);
      if (op.note !== undefined) t.note = op.note || null;
      break;
    }
    case "task.told": {
      const t = state.tasks[op.tid];
      if (!t) break;
      if (op.late && t.told) t.told.late = now;
      else t.told = { day: op.day, at: now, ...(op.lead ? { lead: op.lead } : {}), ...(op.bell ? { bell: op.bell } : {}) };
      break;
    }
    case "task.done": {
      const t = state.tasks[op.tid];
      if (!t) break;
      const was = t.done;
      Object.assign(t, tick(op, now));
      // Reopened: when and by whom, which moves its card up the feed as ticking it off did (task-changes.ts).
      if (was && !t.done) t.reopened = { at: now, by: op.by ? "agent" : "you", post: op.by || null, user: op.user || null };
      if (was !== t.done) taskNews(state, t, t.done ? "done" : "undone", op, now);
      break;
    }
    case "task.sync": {
      // What a connector learned about a task's issue: its title (the task's text, unless you edited that
      // here, and what a long one puts in its note), its state, and whether it's done there. `done_by` tells a
      // task it ticked from one you ticked.
      const t = state.tasks[op.tid];
      if (!t) break;
      if (op.text) t.text = op.text;
      if (op.note !== undefined) t.note = op.note || null;
      if (op.source) t.source = { ...t.source, ...op.source };
      if (typeof op.done === "boolean" && op.done !== t.done) {
        if (!op.done) t.reopened = { at: now, by: "sync", post: null, user: null };
        Object.assign(t, { done: op.done, done_at: op.done ? now : null, done_by: op.done ? "sync" : null, done_post: null });
      }
      break;
    }
    case "task.move": {
      // Its owner's place for it on their list (`rank`), or, `user`, someone it's shared with's on theirs.
      const t = state.tasks[op.tid];
      if (!t) break;
      if (op.user && op.user !== t.owner) (t.ranks ||= {})[op.user] = op.rank;
      else t.rank = op.rank;
      break;
    }
    // Someone on a task besides its owner: `people`, their account ids, each on it since
    // `at`, added `by` (its owner's username), with their own place for it on their list (`ranks`); or taken off
    // (`remove`), as when they leave it.
    case "task.person": {
      const t = state.tasks[op.tid];
      if (!t || !op.user || op.user === t.owner) break;
      const people = t.people || [];
      if (op.remove) {
        t.people = people.filter((x) => x.user !== op.user);
        if (t.for === op.user) {
          delete t.for;
          delete t.told;
          delete t.given;
        }
        if (t.ranks) delete t.ranks[op.user];
      } else if (!people.some((x) => x.user === op.user)) {
        t.people = [...people, { user: op.user, ...roleKept(roleOf(op)), at: now, by: op.by || null, ...(op.booked ? { booked: true as const } : {}) }];
        if (Number.isFinite(op.rank)) (t.ranks ||= {})[op.user] = op.rank;
      } else if (op.role) t.people = people.map((x) => (x.user === op.user ? { user: x.user, ...roleKept(roleOf(op)), at: x.at, by: x.by } : x));
      if (!t.people?.length) delete t.people;
      if (t.ranks && !Object.keys(t.ranks).length) delete t.ranks;
      break;
    }
    case "task.agents": {
      const t = state.tasks[op.tid];
      if (!t) break;
      for (const s of op.set || []) setAgentOn(t, s, now);
      break;
    }
    // From when a task was public or private, and whether its people saw its threads' steps and changes: read by nothing.
    case "task.visibility": {
      const t = state.tasks[op.tid];
      if (!t) break;
      if (op.visibility) {
        if (storedLevel(op.visibility) === "public") t.visibility = "public";
        else delete t.visibility;
      }
      if (typeof op.show_work === "boolean") {
        if (op.show_work) delete t.show_work;
        else t.show_work = false;
      }
      break;
    }
    case "task.remove": {
      // A task from a connector stays, out of sight, so the next sync doesn't bring its issue back.
      const t = state.tasks[op.tid];
      if (t?.source && !op.forget) t.removed = now;
      else delete state.tasks[op.tid];
      break;
    }
    case "task.restore": {
      if (op.task) state.tasks[op.tid] ||= structuredClone(op.task);
      if (state.tasks[op.tid]?.removed) state.tasks[op.tid].removed = null;
      break;
    }
    case "task.send": {
      // Sent to an agent: the session its launch starts is the task's. It may have started already.
      const t = state.tasks[op.tid];
      if (!t) break;
      t.sent.push({ launch: op.launch, agent: op.agent || null, post: state.launches[op.launch]?.post || null, at: now, ...(op.user ? { user: op.user } : {}), ...(op.brought ? { brought: true as const } : {}) });
      linkPost(t, t.sent.at(-1).post, now, "sent");
      break;
    }
    case "task.linked": {
      // A session on another machine, which this one hears of from the hub.
      const e = state.tasks[op.tid]?.sent.find((x) => x.launch === op.launch);
      if (!e) break;
      e.post = op.post;
      linkPost(state.tasks[op.tid], op.post, now, "sent");
      break;
    }
    case "task.page": {
      // A page linked to a task, or unlinked (`linked: false`); with no page, one from before gets its `pages`.
      const t = state.tasks[op.tid];
      if (!t) break;
      taskPages(t);
      if (!op.page) break;
      if (op.linked === false) t.pages = t.pages.filter((e) => e.page !== op.page);
      else linkPage(t, op.page, now, op.by === "agent" ? "agent" : "you");
      break;
    }
    case "task.link": {
      // A post linked to a task, or unlinked (`linked: false`), by the person or by an agent from its post.
      const t = state.tasks[op.tid];
      if (!t) break;
      if (op.linked === false) t.posts = t.posts.filter((e) => e.post !== op.post);
      else if (op.was) linkPost(t, op.post, op.was.at, op.was.by, op.was.user);
      else linkPost(t, op.post, now, op.by ? "agent" : "you", op.user);
      break;
    }
    case "wip.moved": {
      // A WIP of many from before tasks held pull requests: its task has what it had
      // (`task`), or, one agentbook made for a thread, it's put away. Nothing else reads them.
      const w = state.wip_sets?.[op.sid];
      if (!w) break;
      w.archived ||= now;
      w.moved = op.task || null;
      break;
    }
  }
}
