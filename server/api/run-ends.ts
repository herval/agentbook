// A run of an agent's is saved as its prompt goes out (server/routines.ts), before its agent did anything. One whose turn
// then stopped on an error (Claude at its spend limit, an expired sign-in, an API that stays down) was kept as one that
// worked. Here the page hears how that turn ended, from the thread the run is in, and says so on the run (routine.ended):
// - stopped, and nobody goes on with the thread: the run failed, for the reason the agent gave;
// - a later turn there, a fallback's too, ended well: the run worked after all.
//
// What stopped while this page was off is looked at once as it starts, which also takes in the runs from before this was
// kept. Only on the page the flow runs on: the run goes to the person's other pages with the flow (server/records.ts).

import type { Routine, RoutineRun, Session } from "../../plugin/shared/types.ts";
import { str } from "../core/http.ts";
import { firesHere } from "../core/machines.ts";
import { ownerOf } from "../core/refs.ts";
import { commit, relay, state } from "../core/state.ts";
import type { Device } from "../relay.ts";
import { endingOf } from "../run-ends.ts";
import { routineOwner } from "./routines.ts";

const log = (line: string) => console.log(new Date().toISOString().slice(11, 19), line);
// A fallback is picked a moment after the turn that ends, and its machine says when it tries again.
const WAIT_MS = Number(process.env.AGENTBOOK_RUN_ENDS_MS || 5000);
const AGAIN_MS = Math.max(1000, WAIT_MS * 12);

// The thread a thread took over, or itself.
const hostOf = (D: Device, local: string): string => {
  const over = D.store.state.launches[D.store.state.sessions[local]?.launch]?.over;
  return over && D.store.state.sessions[over] ? over : local;
};
// The flows a thread can have runs of: the one that started it, the one whose steps it has, and the ones that go on in it.
function flowsIn(D: Device, s: Session): Routine[] {
  const id = relay.idOf(D, s.id);
  const own = new Set([s.run?.id, s.pipeline?.pipeline?.startsWith("routine:") ? s.pipeline.pipeline.slice(8) : null]);
  const uid = ownerOf(D)?.id;
  return Object.values(state.routines).filter((r) => (own.has(r.id) || r.thread === id) && firesHere(r) && routineOwner(r) === uid);
}
// The run a thread's latest turn is about: the one that started the thread, or the last that wrote there before the turn.
function runIn(D: Device, s: Session, began: string): RoutineRun | undefined {
  const flows = new Set(flowsIn(D, s).map((r) => r.id));
  if (!flows.size) return;
  const id = relay.idOf(D, s.id);
  const lid = s.launch && relay.idOf(D, s.launch);
  return state.routine_runs.findLast((x) => flows.has(x.routine) && !x.pending && !x.skipped && !x.unknown && ((!!lid && x.lid === lid) || (x.post === id && x.at <= began)));
}

const waits = new Map<string, ReturnType<typeof setTimeout>>();
function wait(D: Device, host: string, ms = WAIT_MS): void {
  const key = `${D.id}|${host}`;
  clearTimeout(waits.get(key));
  const t = setTimeout(() => {
    waits.delete(key);
    try {
      look(D, host);
    } catch (e) {
      log(`run ends: ${host}: ${(e as Error).message}`);
    }
  }, ms);
  t.unref?.();
  waits.set(key, t);
}
function look(D: Device, host: string): void {
  const { sessions, launches } = D.store.state;
  const s = sessions[host];
  if (!s || relay.devices.get(D.id) !== D) return;
  const stands = Object.values(sessions).filter((x) => x.launch && launches[x.launch]?.over === host).sort((a, b) => (b.started || "").localeCompare(a.started || ""));
  const began = [s, ...stands].map((x) => x.turn_started || "").sort().at(-1)!;
  const x = runIn(D, s, began);
  if (!x) return;
  const pickup = relay.online(D) && relay.infoOf(D)[`post:${host}`]?.pickup;
  const end = endingOf(x.at, s, stands, { retries: !!pickup && pickup !== "login" });
  if (end === "later") return wait(D, host, AGAIN_MS);
  if (!end || (end === "done" ? !x.stopped : !x.ok && !x.stopped)) return;
  const error = end === "done" ? null : str(end.error, 2000).trim() || "The agent stopped.";
  if (error === (x.error || null) && !!error === !!x.stopped) return;
  commit({ t: "routine.ended", rid: x.routine, id: x.id, error });
  log(`routine ${x.routine}: ${error || "went on after all"}`);
}

// A machine's op (main.ts's onChange): a turn ended, or a thread's fallback changed.
export function runEndsHear(D: Device, op: { t?: string; turn?: string; post?: string } | null | undefined): void {
  if (!op?.post || !((op.t === "session.status" && op.turn === "end") || op.t === "session.fallback")) return;
  const host = hostOf(D, op.post);
  const s = D.store.state.sessions[host];
  if (s && flowsIn(D, s).length) wait(D, host);
}
let started = false;
export function startRunEnds(): void {
  if (started) return;
  started = true;
  // After the machines are back, which say what they try again.
  setTimeout(() => {
    for (const D of relay.devices.values())
      for (const s of Object.values(D.store.state.sessions)) if (s.failed) runEndsHear(D, { t: "session.fallback", post: s.id });
  }, WAIT_MS * 4).unref?.();
}
