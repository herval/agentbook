#!/usr/bin/env node
// Rivet's runtime itself, in this process, against a stand-in for a Rivet endpoint (fake-rivet.ts): what a start sent
// again, a connection that changed, an actor that's gone and a restart do to its threads. test/rivet.ts runs the same
// runtime in a real agentbook. Its files go in a home of its own, set before anything reads where that is, so nothing
// here is imported before it.
// Run: node test/rivet-runtime.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-rivet-runtime-"));
process.env.AGENTBOOK_HOME = HOME;
delete process.env.AGENTBOOK_RIVET;
// Nothing looks again on its own while these checks run, but for the look a start or a message makes.
process.env.AGENTBOOK_RIVET_POLL_MS = "60000";
const { fakeRivet, ACTOR, NAMESPACE, POOL, TOKEN } = await import("./fake-rivet.ts");
const { createRivet } = await import("../plugin/cli/runtimes/rivet/rivet.ts");

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const rivet = await fakeRivet();
const endpoint = rivet.url.replace("http://", `http://${NAMESPACE}:${TOKEN}@`);

// A runtime connected to a stand-in for agentbook-cli's core: the threads it knows of, and what it was told.
type Event = { e: string; thread?: string; mid?: string; text?: string };
function runtime(sessions: Record<string, { id: string; proc: string; state: string; launch?: string }> = {}) {
  const events: Event[] = [];
  const rt = createRivet();
  const ctx = { machine: "test", state: { sessions, messages: [], agents: {} }, emit: (e: Event) => void events.push(e), echo: () => {}, log: () => {}, pending: () => [], deliver: () => {} };
  rt.connect(ctx as never);
  return { rt, events, gone: (id: string) => events.some((e) => e.e === "gone" && e.thread === id) };
}
// What the core asks of a thread: to start one (its id back) and to send one a message.
const started = (rt: ReturnType<typeof runtime>["rt"], prompt: string, lid: string) => rt.start({ prompt, lid }) as Promise<{ id: string }>;
const sent = (rt: ReturnType<typeof runtime>["rt"], id: string, text: string) => rt.send(id, text, [], {} as never) as Promise<unknown>;
const connect = (rt: ReturnType<typeof runtime>["rt"], v: Record<string, string>) => rt.setup.configure(v) as Promise<{ connected: boolean; namespace: string | null }>;
const calls = (key: string) => rivet.calls.filter((c) => c.query["rvt-key"] === key).length;
const bound = () => JSON.parse(fs.readFileSync(path.join(HOME, "cli", "rivet-threads.json"), "utf8"));

try {
  const { rt, events, gone } = runtime();

  // ---------- connecting ----------
  const noNs = await connect(rt, { url: rivet.url.replace("http://", `http://nosuchns:${TOKEN}@`), actor: ACTOR, pool: POOL }).catch((e) => e);
  check(noNs instanceof Error && /has no namespace nosuchns/.test(noNs.message) && !rt.health().connected, `a namespace the endpoint doesn't have doesn't connect (${noNs.message || JSON.stringify(noNs)})`);
  const c = await connect(rt, { url: endpoint, actor: ACTOR, pool: POOL });
  check(c.connected && c.namespace === NAMESPACE, "the right one does");

  // ---------- a start sent again ----------
  // The actor is made, and the prompt breaks on the way: the server sends the start again, with the same launch.
  rivet.failNext("conversation.submit");
  const first = await started(rt, "Hi", "lretry0").catch((e) => e);
  const again = await started(rt, "Hi", "lretry0");
  const made = [...rivet.actors.keys()].filter((k) => k.includes("lretry0"));
  check(first instanceof Error && again.id === "agentbook-lretry0" && made.length === 1 && rivet.actors.get(made[0]).submitted.length === 1, `a start sent again is the same actor, and the prompt is in once (${made.join()})`);
  check(bound()["agentbook-lretry0"]?.actor === ACTOR && bound()["agentbook-lretry0"].namespace === NAMESPACE, "the thread keeps where its actor was made");

  // ---------- a connection that changed ----------
  const id = again.id;
  await connect(rt, { url: endpoint, actor: "another", pool: POOL });
  const elsewhere = await sent(rt, id, "Still there?").catch((e) => e);
  check(elsewhere instanceof Error && (elsewhere as Error & { status?: number }).status === 404 && !gone(id), "connected to another actor now, a thread whose actor isn't there isn't over");
  await connect(rt, { url: endpoint, actor: ACTOR, pool: POOL });
  const back = await sent(rt, id, "Back again").then(() => true, () => false);
  check(back && !gone(id), "and goes on once it's connected where it started");

  // ---------- an actor that's gone ----------
  rivet.actors.delete(id);
  const lost = await sent(rt, id, "Hello?").catch((e) => e);
  check(lost instanceof Error && gone(id), "an actor destroyed where it started ends its thread");
  check(!(id in bound()), "which forgets where its actor was");
  check(!events.some((e) => e.e === "gone" && e.thread !== id), "and no other thread");

  // ---------- a restart ----------
  const session = (id: string, state: string, launch: string) => ({ [id]: { id, proc: `rivet:${id}`, state, launch } });
  const { rt: rt2, events: said } = runtime();
  const starting = async (prompt: string, lid: string) => (await started(rt2, prompt, lid)).id;
  const idle = await starting("One", "lidle0");
  const working = await starting("Two", "lwork0");
  const over = await starting("Three", "lover0");
  rivet.say(idle, "One done.");
  rivet.say(working, "Two going.");
  await sleep(700); // the look each start makes
  const mids = said.filter((e) => e.e === "message" && /^(One done|Two going)\.$/.test(e.text || "")).map((e) => e.mid);
  check(mids.length === 2 && mids[0] !== mids[1], `each actor numbers its messages from 1, and two threads' first replies have ids of their own (${mids.join(", ")})`);
  const before = { idle: calls(idle), working: calls(working) };
  rivet.end(over);
  const { events: after } = runtime({ ...session(idle, "idle", "lidle0"), ...session(working, "working", "lwork0"), ...session(over, "working", "lover0") });
  await sleep(500);
  check(calls(idle) === before.idle, "after a restart, an idle thread's actor isn't asked anything, so a sleeping one stays asleep");
  check(calls(working) > before.working, "a working thread's is");
  const turns = (id: string) => after.filter((e) => e.thread === id && /^turn/.test(e.e)).map((e) => e.e).join();
  check(turns(over) === "turn.end" && turns(working) === "", `one whose run ended while agentbook-cli was down stops working, and one still going goes on (${turns(over) || "nothing"}; ${turns(working) || "nothing"})`);
} catch (err) {
  failures++;
  console.log(`FAIL  ${err.stack}`);
} finally {
  rivet.close();
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
