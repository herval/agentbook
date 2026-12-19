#!/usr/bin/env node
// The composer's presets on every hub (plugin/shared/presets.ts, server/hub-presets.ts): two hubs, alpha and beta,
// each its own store in one process, and each with its own names for the other's agents. One saved on alpha is on beta,
// naming the same agent, workspace and group there; one taken out on beta goes from alpha, and a copy sent before
// doesn't bring it back; one renamed on either is renamed on both; the last used is first on both. Saved apart, two with one bird both stay, the later one under
// another bird on both hubs, and the same settings saved on both are one. Ones from before presets had ids go too. The
// sender sends once, again only once something changed or the other page said hello again, and never to a spoke.
// Run: node test/presets-hubs.ts

import { BIRDS } from "../plugin/shared/ids.ts";
import { bookOf, MAX_PRESETS, mergePresets, presetGone } from "../plugin/shared/presets.ts";
import type { PresetBook } from "../plugin/shared/presets.ts";
import { applyServer } from "../plugin/shared/reducers/server.ts";
import type { ServerOp } from "../plugin/shared/ops.ts";
import { canonical } from "../plugin/shared/signed.ts";
import type { Preset, State } from "../plugin/shared/types.ts";
import { createHubPresets, PRESETS_PATH } from "../server/hub-presets.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ME = "u1";
// Times a second apart, so each thing here happens after the one before.
let clock = Date.parse("2026-12-15T10:00:00.000Z");
const tick = () => new Date((clock += 1000)).toISOString();
let n = 0;

// A hub: its store, and its names for agents (its own machine's as they are there, the other's with its name in
// front), and for records (`alias`: one whose id was taken here).
function makeHub(name: string, knows: string[], alias: Record<string, string> = {}) {
  const state = { prefs: {} } as unknown as State;
  const commit = (op: Json) => applyServer(state, op as unknown as ServerOp, tick());
  const self = `m-${name}`;
  const hub = { on: true };
  const peers: Json[] = [];
  const calls: { to: string; path: string; body: Json }[] = [];
  const answer = { status: 200, missed: 0 };
  const logs: string[] = [];
  const presets = createHubPresets({
    peers: () => peers as never,
    isHub: (m) => m !== "m-gamma",
    fetch: async (row, p, init) => {
      calls.push({ to: row.name, path: p, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ missed: answer.missed }), { status: answer.status });
    },
    book: () => (hub.on ? bookOf(state.prefs[ME]) : null),
    merge: (theirs) => commit({ t: "preset.merge", user: ME, ...theirs }),
    names: {
      refOf: (a) => {
        const [m, local] = a.includes("~") ? a.split("~") : [name, a];
        return m === "stranger" ? null : { machine: `m-${m}`, local };
      },
      idHere: (r) => (r.machine === self ? r.local : knows.includes(r.machine) ? `${r.machine.slice(2)}~${r.local}` : null),
      recordRef: (_kind, id) => ({ id: Object.entries(alias).find(([, here]) => here === id)?.[0] || id, machine: "m-alpha" }),
      recordHere: (_kind, r) => alias[r.id] || r.id,
    },
    log: (l) => void logs.push(l),
  });
  const save = (p: Partial<Preset>) => commit({ t: "preset.save", user: ME, preset: { id: `p${++n}`, made: tick(), ...p } });
  return { name, state, commit, presets, peers, calls, answer, hub, logs, save, list: () => bookOf(state.prefs[ME]).list, used: () => bookOf(state.prefs[ME]).used };
}
type Hub = ReturnType<typeof makeHub>;
const wire = (x: unknown) => JSON.parse(JSON.stringify(x));
const send = (from: Hub, to: Hub, what: unknown = from.presets.share()) => to.presets.take(wire(what), from.name);
const both = (a: Hub, b: Hub) => (send(a, b), send(b, a), send(a, b));
// The same on both: what each would tell the other names everything the same way.
const agree = (a: Hub, b: Hub) => canonical(wire(a.presets.share())) === canonical(wire(b.presets.share()));
const byBird = (h: Hub, bird: string) => h.list().find((p) => p.bird === bird) || null;

// ---------- saved on alpha ----------
const alpha = makeHub("alpha", ["m-beta"]);
const beta = makeHub("beta", ["m-alpha"], { "g-crew": "g-crew-m-alph" });
alpha.save({ bird: "jay", agent: "claude", model: "opus", effort: "xhigh", mode: "plan", ws: "w1", branch: "tree", where: "group:g-crew", ...{ vis: "private" } });
alpha.save({ bird: "manakin", agent: "beta~claude", ws: "w2", where: "plans" });
const took = send(alpha, beta);
check(took?.took && took.missed === 0 && beta.list().map((p) => p.bird).join() === "jay,manakin", `presets saved on alpha are on beta, in the order they were saved (${beta.list().map((p) => p.bird)})`);
const jay = byBird(beta, "jay");
check(jay?.agent === "alpha~claude" && byBird(beta, "manakin")?.agent === "claude", `each with its agent as beta names it: alpha's is another machine's there, beta's its own (${beta.list().map((p) => p.agent)})`);
check(jay?.model === "opus" && jay.effort === "xhigh" && jay.mode === "plan" && jay.branch === "tree" && jay.ws === "w1" && !("vis" in jay), "with its model, effort, mode, workspace and branch, and not the public or private it was saved with before");
check(jay?.where === "group:g-crew-m-alph" && byBird(beta, "manakin")?.where === "plans", `going where it goes, a group by its id on beta (${jay?.where})`);
check(agree(alpha, beta), "both would tell a third hub the same");
check(send(beta, alpha)?.took === false && send(alpha, beta)?.took === false, "told again, neither changes anything");

// ---------- the last used, first on both ----------
beta.commit({ t: "preset.used", user: ME, key: "jay" });
beta.commit({ t: "preset.used", user: ME, key: "agent:alpha~openclaw" });
beta.commit({ t: "preset.used", user: ME, key: "~you" });
send(beta, alpha);
check(alpha.used().jay === beta.used().jay && alpha.used().jay > alpha.used().manakin, "one used on beta is the last used on alpha too");
check(!!alpha.used()["agent:openclaw"] && !!alpha.used()["~you"], `and so are an agent that starts the same way every time, by alpha's name for it, and You (${Object.keys(alpha.used())})`);

// ---------- taken out ----------
const before = wire(alpha.presets.share());
beta.commit({ t: "preset.remove", user: ME, bird: "jay" });
send(beta, alpha);
check(!byBird(alpha, "jay") && !!byBird(alpha, "manakin") && !alpha.used().jay, "one taken out on beta goes from alpha");
check(send(alpha, beta, before)?.took === false && !byBird(beta, "jay"), "and a copy alpha sent before it heard doesn't bring it back");
alpha.save({ bird: "jay", agent: "claude", model: "opus" });
both(alpha, beta);
check(!!byBird(beta, "jay"), "saved again (Undo), it's back on both");

// ---------- saved apart ----------
const [a, b] = [makeHub("alpha", ["m-beta"]), makeHub("beta", ["m-alpha"])];
a.save({ bird: "gannet", agent: "claude" });
b.save({ bird: "gannet", agent: "claude" });
b.commit({ t: "preset.used", user: ME, key: "gannet" });
const [fromA, fromB] = [wire(a.presets.share()), wire(b.presets.share())];
send(a, b, fromA);
send(b, a, fromB);
const other = a.list()[1]?.bird;
check(a.list().length === 2 && a.list()[0].bird === "gannet" && a.list()[0].agent === "claude" && other !== "gannet" && BIRDS.includes(other), `two with one bird, saved apart, both stay: the first keeps it, the later gets another (${a.list().map((p) => `${p.bird}:${p.agent}`)})`);
check(agree(a, b) && b.list()[1]?.agent === "claude" && b.list()[1]?.bird === other, "the same one on both hubs, whichever heard first");
check(b.used()[other] > b.used().gannet, "and when it was used goes with it");
send(a, b, fromA);
send(b, a, fromB);
check(agree(a, b) && a.list()[1]?.bird === other, "the copies sent before, arriving late, don't take it back");
const [c, e] = [makeHub("alpha", ["m-beta"]), makeHub("beta", ["m-alpha"])];
c.save({ bird: "heron", agent: "claude", mode: "plan" });
e.save({ bird: "kite", agent: "alpha~claude", mode: "plan" });
both(c, e);
check(c.list().length === 1 && e.list().length === 1 && c.list()[0].bird === "heron" && agree(c, e), `the same settings saved on both are one preset, the first made (${c.list().map((p) => p.bird)}, ${e.list().map((p) => p.bird)})`);

// ---------- renamed ----------
const [r, s] = [makeHub("alpha", ["m-beta"]), makeHub("beta", ["m-alpha"])];
r.save({ bird: "gannet", agent: "claude" });
r.save({ bird: "heron", agent: "claude", mode: "plan" });
both(r, s);
const stale = wire(r.presets.share());
r.commit({ t: "preset.rename", user: ME, bird: "gannet", to: "Code reviewer" });
check(r.presets.take(stale, "beta")?.took === false && !!byBird(r, "Code reviewer"), "a copy from before a rename, arriving late, doesn't undo it");
both(r, s);
check(agree(r, s) && s.list().length === 2 && byBird(s, "Code reviewer")?.agent === "alpha~claude" && !byBird(s, "gannet") && !s.used().gannet && !!s.used()["Code reviewer"], `one renamed on alpha is renamed on beta, still one preset (${s.list().map((p) => p.bird)})`);
s.commit({ t: "preset.rename", user: ME, bird: "Code reviewer", to: "Critic" });
both(r, s);
check(agree(r, s) && !!byBird(r, "Critic") && r.list().length === 2, "and renamed again on beta, on alpha");
r.commit({ t: "preset.rename", user: ME, bird: "Critic", to: "HERON" });
check(!!byBird(r, "Critic"), "another preset's name isn't given, in any case");
r.commit({ t: "preset.rename", user: ME, bird: "Critic", to: "Scout" });
s.commit({ t: "preset.rename", user: ME, bird: "heron", to: "scout" });
both(r, s);
check(agree(r, s) && r.list().length === 2 && r.list()[0].bird === "Scout" && BIRDS.includes(r.list()[1].bird), `two given one name apart both stay, the later made under a bird (${r.list().map((p) => p.bird)})`);

// ---------- three hubs, all saved apart, heard in any order ----------
let apart = 0;
for (let round = 0; round < 200; round++) {
  const all = ["alpha", "beta", "delta"].map((x) => makeHub(x, ["m-alpha", "m-beta", "m-delta"].filter((m) => m !== `m-${x}`)));
  for (const h of all) for (let i = 0; i < 3; i++) h.save({ bird: BIRDS[40 + Math.floor(Math.random() * 4)], agent: "claude", model: `m${Math.floor(Math.random() * 99)}` });
  const late = all.map((h) => wire(h.presets.share()));
  // Some renamed, a few to the same name.
  for (const h of all) if (Math.random() < 0.5) h.commit({ t: "preset.rename", user: ME, bird: h.list()[0].bird, to: `Name ${Math.floor(Math.random() * 2)}` });
  for (let i = 0; i < 12; i++) {
    const [x, y] = [Math.floor(Math.random() * 3), Math.floor(Math.random() * 3)];
    if (x !== y) send(all[x], all[y], Math.random() < 0.3 ? late[x] : undefined);
  }
  // Then each tells each, as the sender does until nothing is new.
  for (let i = 0; i < 4; i++) for (const x of all) for (const y of all) if (x !== y) send(x, y);
  const birds = all[0].list().map((p) => p.bird);
  if (!agree(all[0], all[1]) || !agree(all[1], all[2]) || new Set(birds).size !== birds.length) apart++;
}
check(apart === 0, `three hubs that saved apart end up with the same, each preset under a bird of its own, whatever order they hear in (200 rounds, ${apart} apart)`);

// ---------- from before presets had ids ----------
const [f, g] = [makeHub("alpha", ["m-beta"]), makeHub("beta", ["m-alpha"])];
f.state.prefs[ME] = { presets: [{ bird: "jay", agent: "claude", made: "2026-12-13T20:34:30.393Z", ws: "w1" }, { bird: "pelican", agent: "codex", made: "2026-12-13T20:34:58.538Z" }], preset_used: { jay: "2026-12-15T14:26:47.557Z" } };
g.save({ bird: "jay", agent: "claude" });
both(f, g);
check(g.list().length === 3 && agree(f, g) && byBird(g, "jay")?.agent === "alpha~claude" && byBird(g, "jay")?.ws === "w1", `ones saved before presets had ids reach beta, and keep their birds (${g.list().map((p) => `${p.bird}:${p.agent}`)})`);
f.commit({ t: "preset.remove", user: ME, bird: "pelican" });
both(f, g);
check(!byBird(g, "pelican") && !byBird(f, "pelican"), "and one of them taken out goes from both");
const [o, q] = [makeHub("alpha", ["m-beta"]), makeHub("beta", ["m-alpha"])];
o.state.prefs[ME] = { presets: [{ bird: "jay", agent: "claude", made: "2026-12-13T20:34:30.393Z" }] };
const old = wire(o.presets.share());
o.commit({ t: "preset.rename", user: ME, bird: "jay", to: "Old timer" });
send(o, q, old);
both(o, q);
check(agree(o, q) && q.list().map((p) => p.bird).join() === "Old timer", `one of them renamed is still that preset on both (${q.list().map((p) => p.bird)})`);

// ---------- how many are kept ----------
const full = (from: number, count: number): PresetBook => ({ list: Array.from({ length: count }, (_, i) => ({ id: `f${from + i}`, bird: BIRDS[from + i], agent: "claude", model: `m${from + i}`, made: new Date(1e12 + (from + i) * 1000).toISOString() })), used: {}, gone: {} });
const merged = mergePresets(full(0, 30), full(30, 30), tick());
check(merged.list.length === MAX_PRESETS && merged.list[0].id === "f20" && !!merged.gone.f0 && canonical(mergePresets(full(30, 30), full(0, 30), "x").list) === canonical(merged.list), `two hubs with 30 each keep the ${MAX_PRESETS} used last, the same ones whichever merges (${merged.list.length})`);
const many: Record<string, string> = {};
for (let i = 0; i < 500; i++) presetGone(many, `g${i}`, new Date(1e12 + i * 1000).toISOString());
check(Object.keys(many).length === 400 && !many.g0 && !!many.g499, "and only the latest 400 gone are remembered");

// ---------- what isn't taken ----------
const was = canonical(alpha.list());
const bad = alpha.presets.take({ presets: [{ id: "x", bird: "dra/gon", agent: { machine: "m-beta", local: "claude" }, made: tick() }, { id: "x", bird: "wren", agent: "claude", made: tick() }, { id: "x", bird: "wren", agent: { machine: "m-beta", local: "claude" } }, null], gone: { y: "never" }, agents: "no", you: 3 }, "beta");
check(bad && !bad.took && canonical(alpha.list()) === was && !alpha.presets.take(null, "beta")?.took && !alpha.presets.take("nonsense", "beta")?.took, "a name that isn't one, an agent with no machine, no time, or no body: nothing changes");
const far = alpha.presets.take({ presets: [{ id: "far", bird: "wren", agent: { machine: "m-omega", local: "claude" }, made: tick() }] }, "beta");
check(far?.missed === 1 && !byBird(alpha, "wren"), "one whose agent is on a machine this page doesn't know is left, and the sender told");
alpha.save({ bird: "owl", agent: "stranger~claude" });
check(!wire(alpha.presets.share()).presets.some((p: Json) => p.bird === "owl"), "and one whose agent isn't on a machine of yours stays here");

// ---------- the sender ----------
alpha.peers.push({ name: "beta", machine: "m-beta", site: "https://beta", key: "kb" }, { name: "gamma", machine: "m-gamma", site: "https://gamma", key: "kg" });
const flush = async () => (alpha.presets.soon(0), await sleep(20), alpha.calls.length);
check((await flush()) === 0, "beta told alpha all it has last: nothing to send it");
alpha.save({ bird: "lark", agent: "claude", effort: "medium" });
check((await flush()) === 1 && alpha.calls[0].to === "beta" && alpha.calls[0].path === PRESETS_PATH, `it sends to beta, a hub, and not to gamma, a spoke (${alpha.calls.map((x) => x.to)})`);
check((await flush()) === 1, "nothing new: nothing sent again");
alpha.save({ bird: "tern", agent: "claude", effort: "low" });
check((await flush()) === 2, "one saved: sent again");
alpha.presets.forget("beta");
check((await flush()) === 3, "beta said hello again: sent again, as it may not have them");
alpha.answer.status = 404;
alpha.save({ bird: "ibis", agent: "claude", effort: "high" });
check((await flush()) === 4 && (await flush()) === 5, "a page that didn't take them (older code) gets them as they're next sent");
Object.assign(alpha.answer, { status: 200, missed: 1 });
check((await flush()) === 6 && (await flush()) === 7, "and so does one that didn't know an agent's machine yet");
alpha.answer.missed = 0;
check((await flush()) === 8 && (await flush()) === 8, "until it has them all");
send(alpha, beta);
alpha.save({ bird: "rook", agent: "claude", effort: "max" });
send(alpha, beta);
send(beta, alpha);
check((await flush()) === 8, "beta's own say it has what's here: nothing to send it back");
alpha.hub.on = false;
alpha.save({ bird: "crane", agent: "codex" });
check((await flush()) === 8 && alpha.presets.take(wire(beta.presets.share()), "beta") === null, "and a page whose machine isn't a hub sends none and takes none");

console.log(failures ? `\n${failures} failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
