// A thread another agent, or another model, took over because its own couldn't go on (plugin/shared/fallbacks.ts): the
// line in its conversation that says who and why, with Switch back; and, where nothing switched by itself, Continue in
// the box that says what stopped it.
import { useState } from "react";
import { elsewhere, held, tookOver, whyStopped } from "../../../plugin/shared/fallbacks.ts";
import type { Fallback } from "../../../plugin/shared/fallbacks.ts";
import { modelName } from "../bar/compose-state.ts";
import { post } from "../../lib/api.ts";
import { clock, hhmm } from "../../lib/format.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import type { Thread } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { LiveLine, showsLive } from "../thread/Live.tsx";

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
  const row = useApp((st) => (id ? st.rows[id] || st.more[id] : null));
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
// None of them could take it, and when the first can.
export const noneLeft = (s: Thread): string => (s.fallback?.out ? ` Every fallback is out${s.fallback.resets ? ` until ${whenBack(s.fallback.resets)}` : ""}.` : "");
