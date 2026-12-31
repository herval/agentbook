// A thread's goal, under its title (plugin/shared/goals.ts): how it stands, why in its agent's own words, for how long,
// and the one button that fits. A press on the rest unfolds it there: the tasks it booked, each with its day, who it's for
// and the thread on it, what its checks said before, and what it used. Edit goal opens its words and when it stops.
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { GOAL_MAX, goalNow, goalSpan, goalSpent, goalWhy, goalWord, mostWords, reasonsBefore, sameGoal } from "../../../plugin/shared/goals.ts";
import type { Goal, GoalKind, GoalMost } from "../../../plugin/shared/goals.ts";
import { waits } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { clock } from "../../lib/format.ts";
import { useNow } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { taskHref, threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Question, TaskRow, Thread } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { MODAL_FORM, ModalForm, ModalSec, useFocusFirst } from "../ModalForm.tsx";
import { seen } from "../post/util.tsx";
import { DayTag, ForWho } from "../tasks/Booked.tsx";
import { TaskOn, TaskTick } from "../tasks/TaskRow.tsx";
import { bookedBy, useTasksUi } from "../tasks/tasks.ts";
import { useSubs } from "./Subs.tsx";
import { capsOf } from "./switches.ts";

const MARK: Record<GoalKind, IconName> = { live: "target", asleep: "target", needs: "hand", paused: "pause", stuck: "alert", over: "stop", done: "check" };
const ACT: Record<GoalKind, string> = { live: "Pause", asleep: "Pause", needs: "Answer", paused: "Resume", stuck: "Message", over: "Go on", done: "Reopen" };

const send = async (s: Thread, body: { do: string; text?: string; limit?: GoalMost | null }) => {
  const r = await post(`/api/sessions/${encodeURIComponent(s.id)}/goal`, body);
  if (r.ok && r.data.queued) toast(waits(r.data, "the goal changes"));
  return r.ok;
};
const say = (id: string) => document.querySelector<HTMLElement>(`form[data-comment="${CSS.escape(id)}"] .text-box :is([contenteditable], textarea)`)?.focus();

// How it stands, and what it waits for its person to answer: a question of its own, or of a thread it started.
function useStanding(s: Thread, g: Goal): { kind: GoalKind; why: string; q: Question | null } {
  const on = new Set([s.id, ...useSubs(s).flatMap((x) => (x.thread && !x.above ? [x.thread.id] : []))]);
  const own = (s as Thread & { questions?: Question[] }).questions; // a card's, with its record
  const q = useApp((st) => [...(Array.isArray(own) ? own : []), ...(st.data?.questions || [])].find((x) => !x.answered && on.has(x.post)) || null);
  const asks = s.effective === "needs" ? seen(s).asking : null;
  const stopped = asks?.kind === "stopped";
  const kind = goalNow(g, s, { asking: !!q || (s.effective === "needs" && !stopped && asks?.kind !== "stuck"), stopped });
  return { kind, q, why: (kind === "needs" && (q?.title || asks?.line)) || (kind === "stuck" && stopped && asks?.line) || goalWhy(g, kind) };
}

// (A row has only how its goal stands, not what that is: server/side.ts.)
export function GoalBar({ s }: { s: Thread }) {
  return s.goal?.text ? <Bar s={s} g={s.goal} /> : null;
}
function Bar({ s, g }: { s: Thread; g: Goal }) {
  const { kind, why, q } = useStanding(s, g);
  const me = useApp((st) => st.me?.username);
  const now = useNow(60e3);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState(false);
  const [busy, setBusy] = useState(false);
  const mine = s.mine !== false;
  const act = async () => {
    if (kind === "done") return setEdits(true);
    if (kind === "stuck" || (kind === "needs" && !q)) return say(s.id);
    if (kind === "needs") {
      const here = document.querySelector<HTMLElement>(`[data-ask="${CSS.escape(q.id)}"]`);
      if (here) here.scrollIntoView({ block: "center", behavior: "smooth" });
      else location.hash = threadHref(s.id, `ask=${encodeURIComponent(q.id)}`);
      return;
    }
    setBusy(true);
    await send(s, { do: kind === "live" || kind === "asleep" ? "pause" : "resume" });
    setBusy(false);
  };
  return (
    <div className={`goalbar is-${kind}`} data-goal={kind}>
      <button className="goalbar-t" type="button" aria-expanded={open} aria-controls={id} title="Goal" onClick={() => setOpen(!open)}>
        <span className="goalbar-i">
          <Icon name={MARK[kind]} />
        </span>
        <span className="goalbar-w">
          <b>
            {goalWord(g, kind, me)}
            {kind === "live" ? <i className="pulse" /> : null}{" "}
            <span className="goalbar-n">
              <time>{goalSpan(g, now)}</time>
              <Icon name="down" className="chev" />
            </span>
          </b>
          {sameGoal(why, s.title) ? null : <span>{plainMentions(why)}</span>}
        </span>
      </button>
      {mine ? (
        <button className="btn btn--line btn--sm" type="button" data-goal-act={ACT[kind]} disabled={busy || !!s.offline} onClick={() => void act()}>
          {ACT[kind]}
        </button>
      ) : null}
      {open ? <More id={id} s={s} g={g} why={why} going={kind !== "done" && kind !== "over"} onEdit={mine ? () => setEdits(true) : null} /> : null}
      <Dialog open={edits} onClose={() => setEdits(false)} className={MODAL_FORM} label="Goal">
        <GoalForm s={s} g={g} kind={kind} onClose={() => setEdits(false)} />
      </Dialog>
    </div>
  );
}

// What's under the bar while that's unfolded. `why`: what the bar says already.
const BEFORE_SHOWN = 5;
function More({ id, s, g, why, going, onEdit }: { id: string; s: Thread; g: Goal; why: string; going: boolean; onEdit: (() => void) | null }) {
  const before = reasonsBefore(g, why).slice(0, BEFORE_SHOWN);
  const used = [goalSpent(g), going && g.limit ? `Stops after ${mostWords(g.limit, byOf(g.limit))}` : ""].filter(Boolean).join(" · ");
  return (
    <div className="goalbar-more" id={id}>
      {sameGoal(g.text, s.title) || sameGoal(g.text, why) ? null : <p className="goal-said">{g.text}</p>}
      <GoalTasks s={s} />
      {before.length ? (
        <section>
          <h3 className="goal-h">Earlier</h3>
          <ol className="goal-checks">
            {before.map((c) => (
              <li key={c.at} className={c.met ? "is-met" : undefined}>
                <time dateTime={c.at}>{clock(c.at)}</time>
                <span>{plainMentions(c.why)}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <footer className="goal-f">
        <span>{used}</span>
        {onEdit ? (
          <button className="btn btn--line btn--sm" type="button" disabled={!!s.offline} onClick={onEdit}>
            <Icon name="pencil" />
            Edit goal
          </button>
        ) : null}
      </footer>
    </div>
  );
}

const HOUR = 3600e3;
const MOSTS: GoalMost[] = [{ ms: HOUR }, { ms: 4 * HOUR }, { ms: 24 * HOUR }, { rounds: 20 }, { rounds: 50 }, { tokens: 1e6 }, { tokens: 5e6 }];
const byOf = (m: GoalMost) => (m.rounds ? "rounds" : m.tokens ? "tokens" : "ms") as keyof GoalMost;
const keyOf = (m: GoalMost | null | undefined) => (m && m[byOf(m)] ? `${byOf(m)}:${m[byOf(m)]}` : "");

// The tasks it booked: the open ones, the soonest first, and the last few done.
const DONE_SHOWN = 5;
function GoalTasks({ s }: { s: Thread }) {
  const all = useApp((st) => st.data?.tasks) as TaskRow[] | undefined;
  useApp((st) => st.rows);
  useTasksUi((st) => st.justDone);
  const { open, done } = bookedBy(s.id, all || []);
  const n = open.length + done.length;
  if (!n) return null;
  return (
    <section>
      <h3 className="goal-h">
        Tasks <span className="muted">{done.length + open.filter((t) => t.done).length} of {n} done</span>
      </h3>
      <ul className="task-list goal-tasks">
        {[...open, ...done.slice(0, DONE_SHOWN)].map((t) => (
          <li key={t.id} className={`task${t.done ? " is-done" : ""}`}>
            <TaskTick t={t} />
            <span className="task-text">
              <a className="task-t" href={taskHref(t)}>
                {t.text}
              </a>{" "}
              <DayTag t={t} chip /> <ForWho t={t} />
            </span>
            <TaskOn t={t} from={false} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// Its words, and when it stops: to change them, or to reopen one that's done.

function GoalForm({ s, g, kind, onClose }: { s: Thread; g: Goal; kind: GoalKind; onClose: () => void }) {
  const [text, setText] = useState(g.text);
  const [most, setMost] = useState(keyOf(g.limit));
  const [busy, setBusy] = useState(false);
  const ref = useFocusFirst();
  const fits = MOSTS.filter((m) => !m.tokens || capsOf(s)?.goalTokens);
  const mosts = keyOf(g.limit) && !fits.some((m) => keyOf(m) === keyOf(g.limit)) ? [g.limit, ...fits] : fits;
  const [by, n] = most.split(":");
  const limit = most ? { [by]: Number(n) } : null;
  const over = kind === "over" || kind === "done";
  const changed = text.trim() !== g.text || most !== keyOf(g.limit);
  const save = async (body: Parameters<typeof send>[1]) => {
    setBusy(true);
    const ok = await send(s, body);
    setBusy(false);
    if (ok) onClose();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // One that ran into its limit goes on as it is, with this one; other words set it going too.
    if (kind === "over" && text.trim() === g.text) return void save({ do: "resume", limit });
    return void save({ do: kind === "done" ? "set" : "words", text: text.trim(), limit });
  };
  return (
    <ModalForm
      title={over ? "Goal" : "Edit goal"}
      onClose={onClose}
      formRef={ref}
      onSubmit={submit}
      acts={
        <>
          <button className="btn btn--line" type="button" disabled={busy || !!s.offline} onClick={() => void save({ do: "clear" })}>
            Remove
          </button>
          <button className="btn btn--dark" type="submit" disabled={busy || !!s.offline || !text.trim() || (!over && !changed)}>
            {over ? ACT[kind] : "Save"}
          </button>
        </>
      }
    >
      <ModalSec>
        <textarea className="goal-words" aria-label="Goal" maxLength={GOAL_MAX} rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        <label className="field goal-most">
          <span>Stop after</span>
          <select value={most} onChange={(e) => setMost(e.target.value)}>
            <option value="">Never</option>
            {mosts.map((m) => (
              <option key={keyOf(m)} value={keyOf(m)}>
                {mostWords(m, byOf(m))}
              </option>
            ))}
          </select>
        </label>
      </ModalSec>
    </ModalForm>
  );
}
