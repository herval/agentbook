// What an agent starts a thread on when another agent brings it in (ab_ping's `model` and `effort`, api/guests.ts): a
// model and an effort its machine says it has (AgentInfo's `models`), or why not, in words for the agent that asked.

import { effortsOf, listedModel, type AgentModels } from "../../plugin/shared/api.ts";
import { relay } from "./state.ts";
import type { AgentRef, PostRef } from "./types.ts";

// A model and an effort asked for, or run on; "" or nothing for its agent's own default.
export interface RunsOn {
  model?: string | null;
  effort?: string | null;
}

export const modelsOf = (known: Pick<AgentRef, "D" | "local">): AgentModels | null => relay.infoOf(known.D)?.[`agent:${known.local}`]?.models || null;

// A model by what an agent calls it: its id, or its name, in any case and with spaces or dashes ("GPT 6.3 Astra"). Named
// only in part ("astra"), it's the newest whose id or name has those words, for a thread on an older one as well. Whole
// words only, and all of them: "GPT 9 Astra" is none, rather than another than was asked for.
const flat = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, "-");
const wordsOf = (s: string) => s.toLowerCase().replace(/([a-z])(\d)/g, "$1-$2").split(/[^a-z0-9.]+/).filter(Boolean);
function named(m: AgentModels | null, want: string): string | null {
  const list = m?.list || [];
  const w = flat(want);
  const id = list.find((x) => flat(x.id) === w)?.id || (m?.default && flat(m.default) === w ? m.default : null);
  if (id) return id;
  const words = wordsOf(want);
  const has = (s: string) => ((its) => words.length > 0 && words.every((x) => its.includes(x)))(wordsOf(s));
  const whole = list.filter((x) => flat(x.name || "") === w);
  const fits = whole.length ? whole : list.filter((x) => has(x.id) || has(x.name || ""));
  return fits.sort(newestFirst)[0]?.id || null;
}
// A model's version, from its id: "gpt-6.3-astra" is 6.3, and "claude-opus-5-5-20260901" 5.5 (a date isn't part of it).
function versionOf(id: string): number[] {
  const words = wordsOf(id);
  const is = (x: string | undefined) => !!x && /^\d{1,3}(\.\d+)*$/.test(x);
  const from = words.findIndex(is);
  const to = words.findIndex((x, i) => i > from && !is(x));
  return from < 0 ? [] : words.slice(from, to < 0 ? undefined : to).flatMap((x) => x.split(".").map(Number));
}
// Of one version, the plainer name first ("sonnet-5" before "sonnet-5-fast"), else as its agent lists them.
function newestFirst(a: { id: string }, b: { id: string }): number {
  const [x, y] = [versionOf(a.id), versionOf(b.id)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return wordsOf(a.id).length - wordsOf(b.id).length;
}

// That in words: "GPT-6.3-Astra at high effort".
export function runWords(m: AgentModels | null, r: RunsOn): string {
  const name = r.model ? m?.list?.find((x) => x.id === r.model)?.name || r.model : "";
  const model = !name ? "its agent's default model" : flat(name) === flat(r.model!) ? name : `${name} (${r.model})`;
  return `${model}${r.effort ? ` at ${r.effort} effort` : ""}`;
}

// What agent `who` starts on, from what was asked (`want`) over what its preset keeps (`kept`); or, for a thread of its
// that's there already (`there`), what that one goes on with, over what it runs on. A kept effort the model asked for
// doesn't take is left to that model's default. An error starts and sends nothing, and lists what there is.
export function pickRun(m: AgentModels | null, who: string, want: RunsOn, kept: RunsOn = {}, there = false): { pick?: RunsOn; error?: string } {
  const nothing = there ? "nothing was sent" : "nothing was started";
  let model = kept.model || "";
  if (want.model) {
    if (!m?.list?.length) return { error: `${who} hasn't said which models it has, so a ping can't pick one, and ${nothing}: leave model out to ${there ? "reach it as it is" : "start it on its default"}.` };
    const id = named(m, want.model);
    if (!id) return { error: `${who} has no model "${want.model}", so ${nothing}. Its models: ${m.list.map((x) => `${x.id}${x.id === m.default ? " (its default)" : ""}`).join(", ")}.` };
    model = id;
  }
  const { efforts } = effortsOf(m, model || m?.default);
  if (!want.effort) return { pick: { model, effort: want.model && kept.effort && !efforts.includes(kept.effort) ? "" : kept.effort || "" } };
  const effort = want.effort.trim().toLowerCase();
  const on = model || m?.default ? runWords(m, { model: model || m?.default }) : who;
  if (!efforts.length) return { error: `${on} lists no effort levels, so a ping can't pick one, and ${nothing}: leave effort out.` };
  if (!efforts.includes(effort)) return { error: `${on} has no effort "${want.effort}", so ${nothing}. Its levels: ${efforts.join(", ")}.` };
  return { pick: { model, effort } };
}

// What a start picked that way runs on: what its machine said as it started (`said`: Codex's), else what was picked,
// else the default its machine lists.
export function startedOn(m: AgentModels | null, pick: RunsOn, said: RunsOn): RunsOn {
  const model = said.model || pick.model || m?.default || "";
  return { model, effort: said.effort || pick.effort || effortsOf(m, model).effort || "" };
}

// What a thread runs on, or will from its next turn: what was picked for it, else what it ran on, else what it was
// started on, else its agent's default.
export function runningOn(p: PostRef): RunsOn {
  const m = modelsOf({ D: p.D, local: p.s.agent });
  const started = p.s.launch ? p.D.store.state.launches[p.s.launch] : null;
  const model = p.s.model_pick || listedModel(m?.list, p.s.model) || p.s.model || started?.model || m?.default || "";
  return { model, effort: p.s.effort_pick || p.s.effort || started?.effort || effortsOf(m, model).effort || "" };
}

// What a ping that asks thread `p` for a model or an effort switches it to (`to`: nothing, when it runs on that), or why
// it can't.
export function switchFor(p: PostRef, name: string, want: RunsOn): { from: RunsOn; to?: RunsOn; error?: string } {
  const from = runningOn(p);
  if (!want.model && !want.effort) return { from };
  const m = modelsOf({ D: p.D, local: p.s.agent });
  const { pick, error } = pickRun(m, name, want, from, true);
  if (!pick) return { from, error };
  const to = { model: pick.model, effort: pick.effort || effortsOf(m, pick.model).effort || "" };
  return to.model === from.model && to.effort === from.effort ? { from } : { from, to };
}
