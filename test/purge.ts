#!/usr/bin/env node
// What goes from the database when an account is deleted (purgeUser), and when a machine becomes a spoke and keeps only
// what's its own (purgeRecords): server/purge.ts, on a store of this test's, read again from its file. Each kind of
// thing a person has is here once for the one who goes and once for the one who stays. Run: node test/purge.ts

import "./harness-home.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../plugin/shared/store.ts";
import { purgeRecords, purgeUser } from "../server/purge.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-purge-"));

// What `who` has, each thing's id saying whose it is; `machine`: the one it belongs to.
type Store = ReturnType<typeof createStore>;
function fill(store: Store, who: string, machine: string) {
  const id = (x: string) => `${x}-${who}`;
  store.commit({ t: "page.create", pid: id("page"), owner: who, title: "Plan", kind: "doc", machine } as never);
  const rid = id("flow");
  store.commit({ t: "routine.write", rid, page: id("page"), owner: who, kind: "code", name: "Count", code: "export default () => ({})", schedule: { kind: "manual" } });
  const at = new Date().toISOString();
  for (let n = 0; n <= 200; n++) store.commit({ t: "routine.run", rid, run: {
    id: `${rid}-${String(n).padStart(3, "0")}`, at, ms: 1, why: "manual", ok: true, v: 1,
  } });
  store.checkpoint(true);
  check(!store.state.routine_runs.some((r) => r.id === rid + "-000") && store.tables.runs.get(rid, rid + "-000"), "the oldest run of " + rid + " is only on disk");
  store.commit({ t: "group.create", gid: id("group"), owner: who, name: "Crew", machine } as never);
  store.commit({ t: "note.create", nid: id("note"), owner: who, title: "Notes", text: "", machine } as never);
  store.commit({ t: "task.add", tid: id("task"), owner: who, text: "Feed the hens", rank: 0, pages: [], posts: [], sent: [], machine } as never);
  store.commit({ t: "workspace.add", wid: id("workspace"), owner: who, name: "Farm", folders: [], machine } as never);
  store.commit({ t: "pipeline.save", pid: id("pipeline"), owner: who, workspace: id("workspace"), version: { id: id("version"), definition: { name: "Count the hens" } }, machine } as never);
  store.commit({ t: "fpost.put", fid: id("post"), owner: who, by: { source: id("source") }, fields: { title: "Deployed" }, machine } as never);
  store.commit({ t: "fsource.put", sid: id("source"), owner: who, name: "Deploys", hash: `hash of ${who}'s key`, machine } as never);
}
const kinds = ["pages", "groups", "notes", "tasks", "workspaces", "pipelines", "feed_posts", "feed_sources"] as const;
const whose = (ids: string[]) => ids.map((x) => x.split("-")[1]).sort().join("+") || "none";
const left = (store: Store) => [...kinds.map((k) => `${k}: ${whose(Object.keys(store.state[k]))}`), `versions: ${whose(store.state.pipeline_versions.map((v) => v.id))}`].join(", ");
const all = (who: string) => [...kinds, "versions"].map((k) => `${k}: ${who}`).join(", ");
// The database as it is on the disk, read as agentbook reads it when it starts.
const again = (file: string) => createStore({ file });

{
  const file = path.join(HOME, "account.db");
  const store = createStore({ file });
  fill(store, "ada", "m1");
  fill(store, "bo", "m1");
  for (const user of ["ada", "bo"]) {
    store.commit({ t: "thread.read", user, post: "t1" });
    store.commit({ t: "thread.read_all", user, posts: ["t1", "t2"] });
  }
  check(left(store) === all("ada+bo"), "two people, each with one of everything", left(store));
  const gone = purgeUser({
    uid: "ada",
    accounts: { deviceIdsOf: () => [], forgetDevices: () => {}, byId: (x: string) => ({ id: x, username: x }) } as never,
    relay: { destroy: () => ({ posts: [], agents: [] }), forgetHomes: () => {} } as never,
    store,
    blobs: { forget: () => 0 } as never,
  });
  const kept = again(file);
  check(!kept.tables.runs.bytes(["flow-ada"]) && kept.tables.runs.get("flow-bo", "flow-bo-000"), "account removal deletes older runs only for the removed account");
  check(left(kept) === all("bo") && gone.posts === 1 && gone.pipelines === 1, "an account deleted takes all of its own with it, its feed's posts and the keys that post there too, and nobody else's", [left(kept), gone]);
  check(!JSON.stringify(kept.state).includes("ada") && !kept.since(0).some((op) => JSON.stringify(op).includes("ada")), "and is nowhere in the database, what it read included", Object.entries(kept.state).filter(([, v]) => JSON.stringify(v)?.includes("ada")).map(([k]) => k));
}
{
  const file = path.join(HOME, "spoke.db");
  const store = createStore({ file });
  fill(store, "here", "m1");
  fill(store, "there", "m2");
  const gone = purgeRecords({ store, keep: (m) => m === null || m === "m1" });
  const kept = again(file);
  check(!kept.tables.runs.bytes(["flow-there"]) && kept.tables.runs.get("flow-here", "flow-here-000"), "a spoke drops older runs from other machines and keeps the local history");
  check(left(kept) === all("here") && gone.posts === 1 && gone.pipelines === 1, "a machine made a spoke keeps what's its own and none of another's", [left(kept), gone]);
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
