#!/usr/bin/env node
// What you set on a thread or an agent travels page to page (plugin/shared/marks.ts, server/api/marks.ts), in one
// process with a stand-in for the other page: archiving or hiding a thread here, or hiding or renaming an agent, is
// kept as a mark that goes to the other page; one that comes from it is set here, on the thread or agent of that
// machine by its id there, each mark by when it was set (an older one changes nothing; two different ones are both
// kept). A thread written in after it was archived there isn't archived here, a mark for a thread this page doesn't
// have yet is set once its machine sends it, and what was set before marks traveled is kept as marks once. An agent's
// picture and bio go too, a picture this page lacks fetched from another page of yours first; the picture its runtime
// gives it doesn't. So does which of its scheduler's jobs post to the feed. A thread dismissed from Needs you is off it on both, until it asks again. A thread's pull requests go as marks too: linked or unlinked on a page, and where each stands as a
// page read it, the later read winning, with the lines a change makes on the thread.
// Run: node test/thread-marks.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PrCard } from "../plugin/shared/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-thread-marks-")));
process.env.AGENTBOOK_HOME = BASE;
// Sent only when the test says: never by itself, on a timer.
process.env.AGENTBOOK_RECORDS_SOON_MS = String(1e9);
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_FILES", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR"]) delete process.env[k];
const { blobs, relay, state, storage, whenRelay } = await import("../server/core/state.ts");
const { PeerTables } = await import("../plugin/shared/storage/peers.ts");
const { sayHubs, sayOwnMachine } = await import("../server/core/machines.ts");
const { agentRef, markAll, postRef } = await import("../server/core/refs.ts");
const { createRecords, RECORDS_PATH } = await import("../server/records.ts");
const marks = await import("../server/api/marks.ts");
const { hasPicture, pictureBytes, savePicture } = await import("../server/avatars.ts");
const { pictureOf } = await import("../plugin/shared/pictures.ts");
// What main.ts hands the relay: only marks hears a machine's changes here.
whenRelay({ onChange: (D, op) => marks.hear(D, op), blobOk: () => true, onHeld: () => {}, onPicture: () => {} });

const ME = "m-alpha";
const PEER = { name: "beta", machine: "m-beta", key: "k-beta", site: "https://beta.example", added: new Date().toISOString() };
sayOwnMachine(() => ({ id: ME, name: "alpha" }));
sayHubs(() => [ME, PEER.machine]);
storage.use(PeerTables).put({ name: PEER.name, machine: PEER.machine, key: PEER.key, site: PEER.site });
let listed = true;
// The pictures beta's page has, and how many times this page asked for one.
const onBeta = new Map<string, Buffer>();
let asked = 0;
marks.startMarks(() => listed, async (pic) => (asked++, onBeta.get(pic.image) || null));
const png = (n: number) => Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from([0, 0, 1, n, 0, 0, 1, n, 8, 6, 0, 0, 0])]);

type Sent = { kind: string; id: string; record?: Record<string, unknown> };
let got: Sent[][] = [];
const records = createRecords({
  peers: () => [PEER],
  isHub: () => true,
  listed: () => true,
  marked: marks.took,
  fetch: async (_row, p, init) => {
    if (p !== RECORDS_PATH) return new Response("{}", { status: 404 });
    got.push(JSON.parse(init.body).records);
    return new Response(JSON.stringify({ took: 0, kinds: records.kinds }), { status: 200 });
  },
});
const send = async () => {
  got = [];
  await records.sendTo(PEER);
  return got.flat();
};
const ALL = records.kinds;
// A mark as beta's page sends it.
const fromBeta = (of: "post" | "agent", machine: string, local: string, set: Record<string, { v: unknown; at: string }>) => ({ kind: "thread_marks", id: `${of}:${machine}:${local}`, record: { id: `${of}:${machine}:${local}`, machine, of, local, set, changed: Object.values(set)[0].at }, rows: {} });
const take = (x: ReturnType<typeof fromBeta>) => records.take([x], { machine: PEER.machine, hub: true, kinds: ALL });
const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Its ids here, as the relay gives them once its machine sends what it has.
const known = (D: ReturnType<typeof relay.device>) => [...Object.keys(D.store.state.agents), ...Object.keys(D.store.state.sessions)].forEach((id) => relay.idOf(D, id));

try {
  // Both machines have a "claude" and a thread each; here alpha's is "claude" and beta's "beta~claude".
  const alpha = relay.device("d-alpha", { name: "alpha" });
  const beta = relay.device("d-beta", { name: "beta" });
  alpha.store.commit({ t: "session.hello", proc: "pa", session_id: "s-a1", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  alpha.store.commit({ t: "session.hello", proc: "pa2", session_id: "s-a2", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  beta.store.commit({ t: "session.hello", proc: "pb", session_id: "s-b1", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  known(alpha);
  known(beta);
  check(relay.idOf(beta, "claude") === "beta~claude", `beta's Claude is "beta~claude" here (${relay.idOf(beta, "claude")})`);
  await send();
  await send();

  // ---------- set here ----------
  markAll(postRef("s-b1"), "post", { t: "session.flag", archived: true });
  const b1 = state.thread_marks["post:m-beta:s-b1"];
  check(b1?.set.archived?.v === true && b1.set.archived.at === beta.store.state.sessions["s-b1"].archived_at && b1.machine === PEER.machine, `archiving beta's thread here keeps a mark, by beta's machine and its id there, with when (${JSON.stringify(b1)})`);
  markAll(agentRef("beta~claude"), "agent", { t: "agent.rename", name: "Claude Beta" });
  check(state.thread_marks["agent:m-beta:claude"]?.set.name?.v === "Claude Beta", "renaming beta's Claude here keeps a mark by its id there, \"claude\"");
  const out = await send();
  check(out.some((r) => r.kind === "thread_marks" && r.id === "post:m-beta:s-b1") && out.some((r) => r.kind === "thread_marks" && r.id === "agent:m-beta:claude"), `both go to beta's page (${out.map((r) => r.id)})`);
  markAll(postRef("s-a1"), "post", { t: "session.flag", hidden: true });
  check(!!state.thread_marks["post:m-alpha:s-a1"]?.set.hidden, "hiding this machine's own thread is a mark too");

  // ---------- set on beta's page ----------
  const t1 = ago(30);
  check(take(fromBeta("post", ME, "s-a1", { archived: { v: true, at: t1 } })) === 1, "alpha's thread, archived on beta's page, is taken");
  const a1 = alpha.store.state.sessions["s-a1"];
  check(a1.archived === true && a1.archived_at === t1, `and archived here, as of when it was there (${a1.archived}, ${a1.archived_at})`);
  check(a1.hidden === true && state.thread_marks["post:m-alpha:s-a1"].set.hidden?.v === true, "the mark set here meanwhile (hidden) stays: each mark by itself");
  check(take(fromBeta("post", ME, "s-a1", { archived: { v: false, at: ago(40) } })) === 0 && a1.archived === true, "brought back there before that: older, nothing changes");
  const since = ago(1);
  check(take(fromBeta("post", ME, "s-a1", { archived: { v: false, at: since } })) === 1 && a1.archived === false, "brought back there since: it's back here too");
  check(take(fromBeta("post", ME, "s-a1", { archived: { v: false, at: since } })) === 0, "the same again changes nothing");

  // You wrote in it after it was archived there: it came back there too, or would have.
  alpha.store.commit({ t: "message.add", post: "s-a2", from: "human", text: "one more thing", when: ago(5) });
  check(take(fromBeta("post", ME, "s-a2", { archived: { v: true, at: ago(10) } })) === 1 && !alpha.store.state.sessions["s-a2"].archived, "archived there before you last wrote in it: it isn't archived here");

  // Dismissed from Needs you: what its last turn ended asking, up to then.
  const { publicState, sessionDetail } = await import("../plugin/shared/store.ts");
  alpha.store.commit({ t: "session.hello", proc: "pa8", session_id: "s-a8", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  known(alpha);
  const asks = (line: string, when: string) => {
    alpha.store.commit({ t: "session.shape", post: "s-a8", shape: { verdict: { kind: "needs_you", line } } });
    alpha.store.commit({ t: "message.add", post: "s-a8", from: "agent", text: "Built.", when });
    alpha.store.commit({ t: "session.status", post: "s-a8", state: "idle", turn: "end" });
  };
  const how = () => ({ row: publicState(alpha.store.state).sessions.find((s) => s.id === "s-a8"), open: sessionDetail(alpha.store.state, "s-a8"), needs: publicState(alpha.store.state).agents.find((a) => a.id === "claude")?.needs });
  asks("OK the 9:00 check", ago(9));
  const at8 = how().row.asking?.at;
  check(how().row.effective === "needs" && how().needs === 1 && !!at8, `a thread whose turn ended needing you does (${how().row.effective}, ${at8})`);
  const moved = how().row.updated;
  markAll(postRef("s-a8"), "post", { t: "session.flag", dismissed: at8 });
  check(how().row.effective === "idle" && !how().row.asking && how().open.effective === "idle" && how().needs === 0 && how().row.updated === moved, `dismissed, it's idle wherever it's listed, in the same place (${how().row.effective})`);
  check(state.thread_marks["post:m-alpha:s-a8"]?.set.dismissed?.v === at8, "and a mark, so it goes to beta's page");
  check(take(fromBeta("post", ME, "s-a8", { dismissed: { v: "", at: new Date(Date.now() + 1000).toISOString() } })) === 1 && how().row.effective === "needs", "put back on beta's page, it needs you here too");
  check(take(fromBeta("post", ME, "s-a8", { dismissed: { v: at8, at: new Date(Date.now() + 2000).toISOString() } })) === 1 && how().row.effective === "idle", "dismissed there, it's idle here");
  asks("OK build 4", ago(1));
  check(how().row.effective === "needs" && how().row.asking?.line === "OK build 4", "asking again after that, it needs you again");
  alpha.store.commit({ t: "session.status", post: "s-a8", state: "idle", turn: "end", failed: "rate_limit", text: "Usage limit" });
  const stopped = how().row.asking;
  check(stopped?.kind === "stopped", `so does one an error stopped (${stopped?.kind})`);
  alpha.store.commit({ t: "session.flag", post: "s-a8", dismissed: stopped?.at });
  check(how().row.effective === "idle", "until that's dismissed, with what it asked before it");

  // An agent, by its id on its machine: beta's own "claude" is "beta~claude" here.
  check(take(fromBeta("agent", PEER.machine, "claude", { hidden: { v: true, at: ago(2) } })) === 1 && beta.store.state.agents.claude.hidden === true && !alpha.store.state.agents.claude.hidden, "beta's Claude hidden there is hidden here, not alpha's");
  check(take(fromBeta("agent", ME, "claude", { name: { v: "Claude Alpha", at: ago(2) } })) === 1 && alpha.store.state.agents.claude.name === "Claude Alpha", "alpha's Claude renamed there is renamed here");
  const before = state.thread_marks["agent:m-beta:claude"].set.name?.v;
  check(take(fromBeta("agent", PEER.machine, "claude", { name: { v: "Older", at: ago(60) } })) === 0 && beta.store.state.agents.claude.name === before, `a name set there before the one here changes nothing (${beta.store.state.agents.claude.name})`);

  // ---------- a thread this page doesn't have yet ----------
  check(take(fromBeta("post", ME, "s-a9", { archived: { v: true, at: ago(3) } })) === 1 && !alpha.store.state.sessions["s-a9"], "a mark for a thread not here yet is kept");
  alpha.store.commit({ t: "session.hello", proc: "pa9", session_id: "s-a9", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  known(alpha);
  marks.hear(alpha, { t: "session.hello" });
  await sleep(1300);
  check(alpha.store.state.sessions["s-a9"]?.archived === true, "and set once its machine sends it");

  // Whether a job of its scheduler posts to the feed, each by the job's id.
  const offs = (D: typeof alpha) => JSON.stringify(D.store.state.agents.claude.feed_off || []);
  markAll(agentRef("beta~claude"), "agent", { t: "agent.job_feed", job: "digest", on: false });
  check(offs(beta) === '["digest"]' && state.thread_marks["agent:m-beta:claude"]?.set["feed:digest"]?.v === false && (await send()).some((r) => r.id === "agent:m-beta:claude"), "a job of beta's Claude kept off the feed here is a mark, which goes to beta's page");
  check(take(fromBeta("agent", ME, "claude", { "feed:digest": { v: false, at: ago(2) }, "feed:water": { v: false, at: ago(2) } })) === 1 && offs(alpha) === '["digest","water"]', `alpha's, kept off there, are off here (${offs(alpha)})`);
  check(take(fromBeta("agent", ME, "claude", { "feed:digest": { v: true, at: ago(1) } })) === 1 && offs(alpha) === '["water"]', "and one posting again there posts here, the other as it was");
  check(take(fromBeta("agent", ME, "claude", { "feed:water": { v: true, at: ago(3) } })) === 0 && take(fromBeta("agent", ME, "claude", { "feed:water": { v: "no", at: ago(0.5) } })) === 0 && offs(alpha) === '["water"]', "an older one, or one that isn't yes or no, changes nothing");

  // ---------- set before marks traveled ----------
  alpha.store.commit({ t: "session.hello", proc: "pa3", session_id: "s-a3", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  known(alpha);
  alpha.store.commit({ t: "session.flag", post: "s-a3", archived: true });
  alpha.store.commit({ t: "agent.hidden", agent: "claude", hidden: true });
  check(!state.thread_marks["post:m-alpha:s-a3"], "a thread archived before marks traveled has no mark");
  check(marks.before() >= 1 && state.thread_marks["post:m-alpha:s-a3"]?.set.archived?.at === alpha.store.state.sessions["s-a3"].archived_at, "before() keeps it, with when it was archived");
  check(state.thread_marks["agent:m-alpha:claude"]?.set.hidden?.v === true && state.thread_marks["agent:m-alpha:claude"].set.name?.v === "Claude Alpha", "and an agent hidden before, its name kept as it was");
  check(marks.before() === 0, "once");

  // ---------- an agent's picture and bio ----------
  const mine = savePicture(png(1));
  markAll(agentRef("beta~claude"), "agent", { t: "agent.avatar", avatar: mine });
  check(JSON.stringify(state.thread_marks["agent:m-beta:claude"]?.set.avatar?.v) === JSON.stringify(mine), "a picture set here on beta's Claude is a mark, by its hash");
  markAll(agentRef("beta~claude"), "agent", { t: "agent.profile", bio: "Ships the backend" });
  check(state.thread_marks["agent:m-beta:claude"]?.set.bio?.v === "Ships the backend", "and a bio it set itself (ab_profile) too");
  const before2 = state.thread_marks["agent:m-alpha:claude"]?.set.avatar;
  markAll(agentRef("claude"), "agent", { t: "agent.avatar", default: true, avatar: { emoji: "🦉" } });
  check(JSON.stringify(state.thread_marks["agent:m-alpha:claude"]?.set.avatar) === JSON.stringify(before2), "the picture its runtime gives it isn't one");
  const out2 = await send();
  check(out2.some((r) => r.id === "agent:m-beta:claude" && (r.record as { set?: { avatar?: unknown } })?.set?.avatar), "it goes to beta's page");
  // Set on beta's page: a picture this page doesn't have yet, which beta's has.
  const theirs = png(2);
  const pic = pictureOf(theirs);
  onBeta.set(pic.image, theirs);
  check(take(fromBeta("agent", ME, "claude", { avatar: { v: pic, at: ago(1) }, bio: { v: "Writes the docs", at: ago(1) } })) === 1, "alpha's Claude, given a picture and a bio on beta's page, is taken");
  check(alpha.store.state.agents.claude.bio === "Writes the docs", "the bio is set here at once");
  await sleep(200);
  check(asked === 1 && hasPicture(pic) && pictureBytes(pic)?.equals(theirs), "its picture's bytes come from beta's page");
  check(alpha.store.state.agents.claude.avatar?.image === pic.image, `and then it's set here (${JSON.stringify(alpha.store.state.agents.claude.avatar)})`);
  const gone = { image: "ab".repeat(10), type: "image/png" };
  take(fromBeta("agent", ME, "claude", { avatar: { v: gone, at: ago(0.5) } }));
  await sleep(200);
  check(alpha.store.state.agents.claude.avatar?.image === pic.image && asked === 2, "one no page has isn't set, and the one there stays");
  marks.hear(alpha, { t: "agent.hello" });
  await sleep(1300);
  check(asked === 2, "nor asked for again right away");
  take(fromBeta("agent", ME, "claude", { avatar: { v: { bird: "Dizzy" }, at: ago(0.4) } }));
  check(alpha.store.state.agents.claude.avatar?.bird === "Dizzy" && asked === 2, "a chosen bird arrives by name without a picture request");
  take(fromBeta("agent", ME, "claude", { avatar: { v: { bird: "unknown" }, at: ago(0.3) } }));
  check(alpha.store.state.agents.claude.avatar?.bird === "Dizzy", "an unknown bird leaves the current avatar alone");
  take(fromBeta("agent", ME, "claude", { avatar: { v: null, at: ago(0.2) } }));
  check(!alpha.store.state.agents.claude.avatar && alpha.store.state.agents.claude.avatar_default?.emoji === "🦉", "reset reveals the runtime avatar on the other page too");
  // An agent's picture it set itself, before marks traveled: its machine's blob, kept where another page can ask.
  const own = png(3);
  const ownPic = pictureOf(own);
  const sha = blobs.put(own);
  beta.store.commit({ t: "agent.hello", agent: "codex", agent_name: "Codex", kind: "codex" });
  known(beta);
  beta.store.commit({ t: "agent.profile", agent: "codex", avatar: { ...ownPic, blob: sha } });
  check(marks.before() >= 1 && JSON.stringify(state.thread_marks["agent:m-beta:codex"]?.set.avatar?.v) === JSON.stringify(ownPic), "before() keeps an agent's picture it set itself, by its hash");

  // ---------- a thread's pull requests ----------
  // Read from GitHub as you, with your GitHub connector, on one page: a page without one shows where they stand as
  // that page read them. Linked or unlinked by hand, or found on a branch, on one page: so on the others.
  const PR = "https://github.com/acme/app/pull/7";
  const card = (state: string, extra: Record<string, unknown> = {}): PrCard => ({ number: 7, title: "Retry the sync", url: PR, state, head: "fix-sync", base: "main", sha: "abc1234", author: "me", mine: true, updated: ago(1), closed: null, mergeable: "yes", merge_state: "clean", review: null, checks: { pass: 3, fail: 0, pending: 0, skip: 0, total: 3 }, threads: 0, comments: 0, add: 4, del: 1, files: 1, merged_by: null, failing: [], reviewer: null, waiting: [], said: [], red: false, ...extra }) as PrCard;
  alpha.store.commit({ t: "session.hello", proc: "pa4", session_id: "s-a4", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  alpha.store.commit({ t: "session.pr", post: "s-a4", url: PR, number: 7, repo: "acme/app", how: "opened", at: ago(20) });
  known(alpha);
  check(!state.thread_marks["post:m-alpha:s-a4"], "a pull request its machine said it opened is no mark: every page has that from the machine");
  const readAt = ago(4);
  markAll(postRef("s-a4"), "post", { t: "session.pr", url: PR, gh: card("open"), read: readAt });
  const m4 = state.thread_marks["post:m-alpha:s-a4"];
  check(m4?.set[`gh:${PR}`]?.at === readAt && (m4.set[`gh:${PR}`].v as { state?: string }).state === "open" && !m4.set[`pr:${PR}`], `where it stands, read here, is a mark, with when it was read (${JSON.stringify(m4?.set[`gh:${PR}`]?.at)})`);
  const out3 = await send();
  check(out3.some((r) => r.id === "post:m-alpha:s-a4"), "and goes to beta's page");
  // beta's page read it later: merged.
  check(take(fromBeta("post", ME, "s-a4", { [`gh:${PR}`]: { v: card("merged", { merged_by: "me", closed: ago(2) }), at: ago(2) } })) === 1, "a later read on beta's page is taken");
  const a4 = () => alpha.store.state.sessions["s-a4"].prs[PR];
  check(a4().gh?.state === "merged" && a4().read === ago(2).slice(0, 16) + a4().read.slice(16), `where it stands is beta's read now (${a4().gh?.state})`);
  check(alpha.store.state.sessions["s-a4"].updates.some((u) => u.pr?.kind === "merged" && /Merged #7/.test(u.text)), "with the line that change makes on the thread, as a read here would have");
  const lines = alpha.store.state.sessions["s-a4"].updates.length;
  check(take(fromBeta("post", ME, "s-a4", { [`gh:${PR}`]: { v: card("open"), at: ago(10) } })) === 0 && a4().gh?.state === "merged", "an earlier read there changes nothing");
  check(alpha.store.state.sessions["s-a4"].updates.length === lines, "nor makes a line");
  // Unlinked on beta's page; a read there later doesn't link it again.
  check(take(fromBeta("post", ME, "s-a4", { [`pr:${PR}`]: { v: { url: PR, number: 7, repo: "acme/app", at: ago(20), how: "opened", off: true }, at: ago(1) } })) === 1 && a4().off === true, "unlinked on beta's page, it's unlinked here");
  check(take(fromBeta("post", ME, "s-a4", { [`gh:${PR}`]: { v: card("merged", { comments: 1 }), at: ago(0.5) } })) === 1 && a4().off === true && a4().gh?.comments === 1, "a read there since changes where it stands, and it stays unlinked");
  markAll(postRef("s-a4"), "post", { t: "session.pr", url: PR, number: 7, repo: "acme/app", how: "you", at: new Date().toISOString(), off: false });
  check(state.thread_marks["post:m-alpha:s-a4"].set[`pr:${PR}`]?.v.off === false && a4().how === "opened", "linked again here by hand: its mark says so, and it keeps how it came first");
  // A branch's pull request found on beta's page, for a thread here that had none: linked here, and where it stands.
  alpha.store.commit({ t: "session.hello", proc: "pa5", session_id: "s-a5", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  known(alpha);
  const PR8 = "https://github.com/acme/app/pull/8";
  check(take(fromBeta("post", ME, "s-a5", { [`pr:${PR8}`]: { v: { url: PR8, number: 8, repo: "acme/app", at: ago(3), how: "branch" }, at: ago(3) }, [`gh:${PR8}`]: { v: card("open", { number: 8, url: PR8 }), at: ago(3) } })) === 1, "a branch's pull request found on beta's page is taken");
  const a5 = alpha.store.state.sessions["s-a5"].prs?.[PR8];
  check(a5?.how === "branch" && a5.gh?.number === 8 && !a5.off, `it's linked here, with where it stands (${JSON.stringify(a5 && { how: a5.how, n: a5.gh?.number })})`);
  check(take(fromBeta("post", ME, "s-a5", { [`gh:${PR8}`]: { v: card("open", { number: 9, url: PR8 }), at: ago(1) } })) === 0, "a card that isn't that pull request's isn't taken");
  // Read before reads were timed: kept as a mark from long ago, which a read anywhere since replaces, and a page that
  // has its own card from before doesn't take.
  alpha.store.commit({ t: "session.hello", proc: "pa6", session_id: "s-a6", agent: "claude", agent_name: "Claude", kind: "claude-code" });
  alpha.store.commit({ t: "session.pr", post: "s-a6", url: PR, number: 7, repo: "acme/app", how: "opened", at: ago(30) });
  alpha.store.commit({ t: "session.pr", post: "s-a6", url: PR, gh: card("draft") });
  known(alpha);
  check(marks.before() >= 1 && state.thread_marks["post:m-alpha:s-a6"]?.set[`gh:${PR}`]?.at === "2000-01-01T00:00:00.000Z", "before() keeps a card read before as read long ago");
  take(fromBeta("post", ME, "s-a6", { [`gh:${PR}`]: { v: card("open"), at: "2000-01-01T00:00:00.000Z" } }));
  check(alpha.store.state.sessions["s-a6"].prs[PR].gh?.state === "draft", "another page's card from before doesn't replace this page's");

  // ---------- no list of hubs signed ----------
  listed = false;
  markAll(postRef("s-a2"), "post", { t: "session.flag", hidden: true });
  check(!state.thread_marks["post:m-alpha:s-a2"]?.set.hidden, "with no list of hubs signed, nothing is kept to travel");
} finally {
  fs.rmSync(BASE, { recursive: true, force: true });
}

if (failures) console.log(`\n${failures} failed`);
else console.log("\nAll checks passed");
process.exit(failures ? 1 : 0);
