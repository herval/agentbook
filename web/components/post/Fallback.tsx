// A thread another agent, or another model, took over because its own couldn't go on (plugin/shared/fallbacks.ts): the
// line in its conversation that says who and why, with Switch back; and, where nothing switched by itself, Continue in
// the box that says what stopped it.
import { useState } from "react";
import { elsewhere, held, refusedWords, tookOver, whyStopped } from "../../../plugin/shared/fallbacks.ts";
import type { Fallback } from "../../../plugin/shared/fallbacks.ts";
import { modelName } from "../bar/compose-state.ts";
import { post } from "../../lib/api.ts";
import { clock, hhmm } from "../../lib/format.ts";
import { agentOf, threadRow, useApp } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import type { Guest } from "../thread/guest-rows.ts";
import { LiveLine, showsLive } from "../thread/Live.tsx";
import { FailedStart } from "../thread/Subs.tsx";

// When a limit resets: "15:53" today, else with its day.
export const whenBack = (iso: string): string => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? hhmm(iso) : `${d.toLocaleDateString(undefined, d.getTime() - Date.now() < 6 * 86400e3 ? { weekday: "short" } : { month: "short", day: "numeric" })} ${hhmm(iso)}`;
};
// "Week" -> "weekly limit", "Opus, week" -> "weekly Opus limit".
function limitWords(limit: string | undefined): string {
  if (!limit) return "a usage limit";
  const [span, model] = limit.split(", ").reverse();
  const each = { week: "weekly", day: "daily", month: "monthly" }[span.toLowerCase()] || span.toLowerCase();
  return `the ${each}${model ? ` ${model}` : ""} limit`;
}
function whyWords(f: Fallback, machine: string | undefined): string {
  if (f.why === "usage") return `hit ${limitWords(f.limit)}${f.resets ? `, which resets at ${whenBack(f.resets)}` : ""}`;
  if (f.why === "login") return `is signed out${machine ? ` on ${machine}` : ""}`;
  if (f.why === "account") return "was refused by the account";
  return f.why === "down" ? "got no answer from the API" : "was stuck";
}
const named = (agent: string, model?: string | null) => `${agentOf(agent).name}${model ? ` ${modelName(agent, model)}` : ""}`;

async function ask(s: Thread, what: "go" | "back") {
  return post(`/api/sessions/${encodeURIComponent(s.id)}/fallback`, { do: what });
}
function Act({ s, what, label, className }: { s: Thread; what: "go" | "back"; label: string; className: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`btn btn--sm ${className}`}
      type="button"
      data-fallback={what}
      disabled={busy || !!s.offline}
      onClick={async () => {
        setBusy(true);
        await ask(s, what).catch(() => null);
        setBusy(false);
      }}
    >
      {label}
    </button>
  );
}

export const showsFallback = (s: Thread): boolean => s.mine !== false && tookOver(s.fallback);
export function FallbackLine({ s }: { s: Thread }) {
  const f = s.fallback;
  if (!showsFallback(s) || !tookOver(f)) return null;
  // The same agent on another model: which model each is.
  const same = f.agent === s.agent;
  return (
    <div className="fbk-line" data-fallback-line="">
      <Icon name="sync" />
      <span>
        {`${named(s.agent, same ? f.was?.model : null)} ${whyWords(f, s.machine)}. `}
        <b>{`${named(f.agent, same ? f.model : null)} took over at ${clock(f.at)}.`}</b>
      </span>
      <Act s={s} what="back" label="Switch back" className="btn--line" />
    </div>
  );
}
// What the one that took it over is doing, where the thread's own live line goes.
export function FallbackLive({ s }: { s: Thread }) {
  const f = s.fallback;
  const id = elsewhere(f) ? f.post || f.lid : null;
  const row = useApp((st) => (id ? threadRow(id, st) : null));
  const guest = (s.guests || []).find((g) => g.id === id);
  if (!id || s.mine === false) return null;
  const g = { ...(guest || {}), ...(row || {}), ...(guest?.rt ? { rt: guest.rt } : {}) } as Thread;
  return g.id && showsLive(g) ? <LiveLine s={g} /> : null;
}

// In the box that says what stopped it: its agent's fallbacks take it on. By name, where there's one.
export function ContinueWith({ s, className = "btn--dark" }: { s: Thread; className?: string }) {
  const list = agentOf(s.agent).fallbacks?.list || [];
  if (s.mine === false || !list.length || held(s.fallback) || !whyStopped(s.failed?.error)) return null;
  const [one] = list;
  return <Act s={s} what="go" label={list.length > 1 ? "Continue with a fallback" : `Continue with ${named(one.agent, one.agent === s.agent ? one.model : null)}`} className={className} />;
}
// The ones that couldn't start, while nobody has the thread: under what stopped it, why each couldn't, with what starts
// that one again. Also where that isn't the thread's person's to put right, so it doesn't need them: an API that's down,
// or a stuck turn that was stopped, which left no error to say so.
type Refused = Guest & { error?: string };
const idle = (s: Thread) => s.effective !== "working" && s.effective !== "starting";
const waits = (s: Thread) => s.effective === "needs" || (!!s.fallback?.out && idle(s) && (!s.failed || whyStopped(s.failed.error) === "down"));
export const fallbacksRefused = (s: Thread): Refused[] => (s.mine === false || held(s.fallback) || !waits(s) ? [] : ((s.guests || []) as Refused[]).filter((g) => g.over && !g.removed && g.effective === "failed"));
export function FallbacksRefused({ s }: { s: Thread }) {
  return (
    <>
      {fallbacksRefused(s).map((g) => (
        <FailedStart key={g.id} id={g.id} agent={g.agent} error={g.error || ""} title={`Couldn't start ${agentOf(g.agent).name}`} may />
      ))}
    </>
  );
}
// None of them could take it: which couldn't start, and why, unless that one's box says so; and when the first of the
// others can.
export const noneLeft = (s: Thread): string => {
  const f = s.fallback;
  if (!f?.out) return "";
  const refused = f.refused || [];
  const boxed = fallbacksRefused(s).map((g) => g.agent);
  const others = !refused.length || (agentOf(s.agent).fallbacks?.list || []).some((p) => !refused.some((x) => x.agent === p.agent));
  return [
    refusedWords({ ...f, refused: refused.filter((x) => x.error || !boxed.includes(x.agent)) }, (id) => agentOf(id).name),
    others && `Every ${refused.length ? "other " : ""}fallback is out${f.resets ? ` until ${whenBack(f.resets)}` : ""}.`,
  ]
    .filter(Boolean)
    .map((x) => ` ${x}`)
    .join("");
};
