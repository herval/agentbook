// What Chrome's side panel needs of a person's page to draw the Feed's own box (web/components/bar/launch-opts.tsx reads it
// there as it reads the page's data here): the agents a thread can start with, their models and modes, the workspaces
// with their branches, the pages and groups a thread can go on, the presets, and what @ names there: pages and their
// widgets, docs, tasks and contacts. Not the page's data whole: a paired browser gets names and folders to pick from, and nothing
// of what's in them.
//
// Chrome works in private threads only. So a page or a group is offered, and taken, only while nobody else would see
// a thread there. The same goes for naming a task or a group in a message, which puts the thread on it. Naming a page or
// a doc only tells the agent about it, so every one the person sees can be named; so can each of their contacts, who
// isn't put on the thread by it, nor told.
import fs from "node:fs";
import type { BrowserApp } from "../../plugin/shared/browser.ts";
import type { ChromeStart } from "../../plugin/shared/chrome.ts";
import { ADMIN } from "../../plugin/shared/admin.ts";
import { groupsIn, tasksIn } from "../../plugin/shared/mentions.ts";
import { presetNameFrom } from "../../plugin/shared/presets.ts";
import type { Avatar, Task } from "../../plugin/shared/types.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import type { User } from "../accounts.ts";
import { pictureFile } from "../avatars.ts";
import { groupMay, pageKeepers, pageMay, taskMay } from "../core/may.ts";
import { contactOf } from "../core/follows.ts";
import { accounts, blobs, state } from "../core/state.ts";
import { groupUids } from "./groups.ts";
import type { View } from "./views.ts";

const only = (ids: string[], uid: string) => ids.every((id) => id === uid);
export function soloPage(u: User, id: string) {
  const p = state.pages[id];
  return !!p && !p.archived && atLeast(pageMay(u, p), "edit") && only(pageKeepers(p), u.id);
}
export function soloGroup(u: User, id: string) {
  const g = state.groups[id];
  return !!g && !g.archived && atLeast(groupMay(u, g), "edit") && only(groupUids(g), u.id);
}

const soloTask = (u: User, t: Task) => t.owner === u.id && !t.people?.length;
// What a message from Chrome would put its thread on by naming it, where someone else would see the thread: why it
// can't go, or null.
export function namesShared(u: User, text: string): string | null {
  const why = (what: string, name: string) => `Someone else is ${what} "${name}". Chrome needs a private thread.`;
  const task = tasksIn(text, state.tasks).map((x) => x.task).find((t) => !t.removed && atLeast(taskMay(u, t), "edit") && !soloTask(u, t));
  if (task) return why("on the task", task.text);
  const group = groupsIn(text, state.groups).map((x) => x.group).find((g) => atLeast(groupMay(u, g), "edit") && !soloGroup(u, g.id));
  return group ? why("in the group", group.name) : null;
}

// The panel can't load a picture from the page with its credential, so a small one goes along. A bigger one shows as
// the agent's bird.
const PICTURE_MAX = 60_000;
export function carried(pic: (Avatar & { blob?: string }) | null | undefined): Avatar | null {
  if (!pic?.image) return pic || null;
  const file = pic.blob && blobs.has(pic.blob) ? blobs.file(pic.blob) : pictureFile(pic);
  if (!file || !/^image\/(png|jpeg|gif|webp)$/.test(pic.type || "")) return null;
  try {
    if (fs.statSync(file).size > PICTURE_MAX) return null;
    return { image: `data:${pic.type};base64,${fs.readFileSync(file).toString("base64")}`, type: pic.type };
  } catch {
    return null;
  }
}

export function browserApp(u: User, view: View, ids: Set<string>): BrowserApp {
  const agents = view.agents.filter((a) => ids.has(a.id));
  const on = new Set(agents.map((a) => a.machine));
  return {
    machine: view.machine || undefined,
    machines: view.machines.filter((m) => on.has(m.name)).map(({ name, mine, online, spoke, home, clone_dir }) => ({ name, mine, online, spoke, home, clone_dir })),
    machines_gone: view.machines_gone,
    agents: agents.map((a) => ({
      id: a.id, name: a.name, kind: a.kind, runtime: a.runtime, machine: a.machine, host: a.host, created: a.created, mine: true,
      offline: a.offline, machine_off: a.machine_off, models: a.models, modes: a.modes, folders: a.folders, repos: a.repos,
      avatar: carried(a.avatar), avatar_default: carried(a.avatar_default),
    })),
    workspaces: (view.workspaces || []).map(({ id, name, repo, url, folders, owner, created }) => ({ id, name, repo, url, folders, owner, created })),
    folders: view.folders.filter((f) => on.has(f.machine)).map(({ machine, root, name, remote, url, branch, branches, last, sessions, wip }) => ({
      machine, root, name, remote, url, branch, branches, last, sessions,
      // What's in progress on each branch, without the threads on it.
      wip: wip?.map(({ posts: _, ...w }) => w),
    })),
    cloning: view.cloning.filter((c) => on.has(c.machine)),
    // `can_edit`: a thread can go on it.
    pages: view.pages.filter((p) => !p.archived).map(({ id, title, emoji, kind, machine, mine, updated, moved, by, widgets, followed, can_edit }) => ({
      id, title, emoji, kind, machine, mine, updated, moved, by: by?.agent ? { agent: by.agent } : undefined, followed, can_edit: !!can_edit && soloPage(u, id),
      widgets: widgets?.map((w) => ({ id: w.id, type: w.type, title: w.title })),
    })),
    notes: (view.notes || []).filter((n) => !n.archived).map(({ id, title, emoji, updated, mine, owner_name }) => ({ id, title, emoji, updated, mine, ...(mine ? {} : { owner_name }) })),
    tasks: (view.tasks || []).filter((t) => !t.scope && soloTask(u, state.tasks[t.id])).map(({ id, text, rank, done, group, pages }) => ({ id, text, rank, done, group, pages: pages?.map(({ page }) => ({ page })) })),
    groups: (view.groups || []).filter((g) => soloGroup(u, g.id)).map(({ id, name, emoji, updated, mine }) => ({ id, name, emoji, updated, mine })),
    presets: view.presets,
    people: accounts.list().filter((p) => p.id !== u.id && contactOf(u.id, p.id)).map((p) => ({ username: p.username, display_name: p.display_name, avatar: carried(p.avatar), contact: true })),
  } as unknown as BrowserApp;
}

// A folder the page already lists for a machine: a paired browser starts threads in those, never in one it names.
export const knownRoot = (view: View, machine: string, root: string) =>
  view.folders.some((f) => f.machine === machine && f.root === root) || !!view.workspaces?.some((w) => w.folders.some((f) => f.machine === machine && f.path === root));

// What a paired browser's start may say of how and where the thread runs, checked: what /api/launch takes, or why not.
export function chromeStart(u: User, view: View, machine: string, asked: unknown): Record<string, unknown> | string {
  const b = (asked && typeof asked === "object" ? asked : {}) as Record<keyof ChromeStart, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["model", "effort", "mode"] as const) if (typeof b[k] === "string" && b[k]) out[k] = b[k];
  if (out.mode === ADMIN) return "Threads on Admin start in agentbook, not in Chrome.";
  const bird = presetNameFrom(b.bird);
  if (bird) out.bird = bird;
  if (typeof b.root === "string" && b.root) {
    if (!knownRoot(view, machine, b.root)) return "Folder missing. Choose the workspace again.";
    out.root = b.root;
    if (b.worktree === true) {
      out.worktree = true;
      if (typeof b.branch === "string" && b.branch) out.branch = b.branch;
    }
  } else if (typeof b.clone === "string" && b.clone) {
    if (!view.workspaces?.some((w) => b.clone === w.url || b.clone === w.repo)) return "Workspace missing. Choose the workspace again.";
    out.clone = b.clone;
  }
  if (typeof b.page === "string" && b.page) {
    if (!soloPage(u, b.page)) return "Someone else is on the page. Chrome needs a private thread.";
    out.page = b.page;
  }
  if (typeof b.group === "string" && b.group) {
    if (!soloGroup(u, b.group)) return "Someone else is in the group. Chrome needs a private thread.";
    out.group = b.group;
  }
  return out;
}
