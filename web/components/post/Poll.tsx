// A poll (server/api/polls.ts): a question's options as bars, each with who picked it, which a press votes for. The same
// one shows wherever a post holds a poll: its card on the feed and in its group, its own page, and the conversation of
// the thread it was asked in. NewPoll is the form the Poll button opens in a group's box and a thread's.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { post } from "../../lib/api.ts";
import { hueVars, plural } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { threadHref } from "../../lib/route.ts";
import type { FPostRow, PollFace, PollRow } from "../../lib/types.ts";
import { OPTION_MAX, POLL_MAX, POLL_MIN } from "../../../plugin/shared/polls.ts";
import { TITLE_MAX } from "../../../plugin/shared/feed-posts.ts";
import { agentName } from "../../lib/agents.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Opt } from "../tasks/Chips.tsx";

// At most this many faces on a bar: the count beside them says how many there are.
const FACES = 5;
const FaceOf = ({ v }: { v: PollFace }) => <span title={v.name}>{v.you ? <YouAvatar /> : v.thread || v.agent ? <Avatar agent={v.agent} size="av--sm" /> : <PersonAvatar who={v.user} size="av--sm" />}</span>;

export function Poll({ id, poll: p }: { id: string; poll: PollRow }) {
  // What you pressed, drawn at once: your vote as the server has it comes after.
  const [sent, setSent] = useState<string | null>(null);
  const [why, setWhy] = useState(false);
  const [busy, setBusy] = useState<"close" | "wake" | null>(null);
  const at = `/api/polls/${encodeURIComponent(id)}`;
  const you = sent || p.you;
  const can = p.may && !p.closed;
  const reasons = p.options.reduce((n, o) => n + o.votes.filter((v) => v.why).length, 0);
  const vote = async (pick: string) => {
    if (!can || sent || pick === p.you) return;
    setSent(pick);
    await post(`${at}/vote`, { pick });
    setSent(null);
  };
  const act = async (what: "close" | "wake") => {
    setBusy(what);
    await post(`${at}/${what}`);
    setBusy(null);
  };
  return (
    <div className={`pl${p.closed ? " is-closed" : ""}`} data-poll={id}>
      <div className="poll" role="group" aria-label="Options">
        {p.options.map((o) => {
          const said = why ? o.votes.filter((v) => v.why) : [];
          const n = o.votes.length + (sent ? Number(sent === o.id) - Number(p.you === o.id) : 0);
          return (
            <div key={o.id} className="pl-o">
              <button className={`poll-opt${you === o.id ? " is-you" : ""}${o.top && !p.closed?.tie ? " is-top" : ""}`} type="button" data-vote={o.id} aria-pressed={you === o.id} disabled={!can} onClick={() => void vote(o.id)}>
                <span className="fill" style={{ width: `${(100 * n) / Math.max(1, p.voters)}%` }} />
                <b>{o.label}</b>
                <span className="pl-faces">
                  {o.votes.slice(0, FACES).map((v) => (
                    <FaceOf key={v.key} v={v} />
                  ))}
                </span>
                <span className="pick">{n || ""}</span>
              </button>
              {said.length ? (
                <ul className="pl-why">
                  {said.map((v) => (
                    <li key={v.key}>
                      {v.thread ? <a href={threadHref(v.thread)}>{v.name}</a> : <b>{v.name}</b>}
                      <span>{v.why}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="pl-foot">
        <b>{p.closed ? (p.closed.tie ? "Closed: a tie" : "Closed") : `${p.voted} of ${p.voters} voted`}</b>
        {p.closed ? (
          <span>
            {plural(p.cast, "vote")}
            {p.passed ? `, ${p.passed} passed` : ""}
          </span>
        ) : p.passed ? (
          <span>{p.passed} passed</span>
        ) : null}
        <span className="acts">
          {reasons ? (
            <button className="btn btn--sm" type="button" aria-expanded={why} onClick={() => setWhy(!why)}>
              {why ? "Hide reasons" : plural(reasons, "reason")}
            </button>
          ) : null}
          {!p.closed && p.idle ? (
            <button className="btn btn--sm btn--dark" type="button" data-poll-wake="" disabled={!!busy} onClick={() => void act("wake")}>
              Wake {plural(p.idle, "idle thread")}
            </button>
          ) : null}
          {p.can_close ? (
            <button className="btn btn--sm btn--line" type="button" data-poll-close="" disabled={!!busy} onClick={() => void act("close")}>
              Close poll
            </button>
          ) : null}
        </span>
      </div>
    </div>
  );
}

// Whether it waits on your vote.
export const pollWaits = (p: FPostRow) => !!p.poll?.may && !p.poll.you && !p.poll.closed;

// One asked in a thread, in its conversation: from whoever asked, the question over its options.
export function PollInConvo({ p }: { p: FPostRow }) {
  const a = p.poster.agent;
  return (
    <div className={`cmt cmt-poll${a ? " cmt-agent" : ""}`} style={a ? hueVars(a) : undefined}>
      {a ? <Avatar agent={a} size="av--sm" /> : p.mine ? <YouAvatar /> : <PersonAvatar who={p.poster.user} size="av--sm" />}
      <div className="cmt-wide">
        <div className="cmt-bub">
          <b>{a ? agentName(a, p.poster.label) : p.mine ? "You" : p.poster.name}</b>
          <p>{p.title}</p>
          <Poll id={p.id} poll={p.poll} />
        </div>
      </div>
    </div>
  );
}

/* ---------- a new one ---------- */

// Asking more idle threads than this takes a second press: each is a turn (Broadcast's BROADCAST_ASK).
const ASK_TWICE = 10;
// When it may close, besides once all have voted: what the server takes (a while, or a time).
function closings(now = new Date()): { value: string; label: string }[] {
  const at = (days: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const today = at(0, 18);
  const time = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return [
    { value: "", label: "Closes when all have voted" },
    { value: "30m", label: "Closes in 30 minutes" },
    ...(today.getTime() - now.getTime() > 3600e3 ? [{ value: today.toISOString(), label: `Closes today at ${time(today)}` }] : []),
    { value: at(1, 9).toISOString(), label: `Closes tomorrow at ${time(at(1, 9))}` },
  ];
}
let optionKey = 0;
const blank = () => ({ key: ++optionKey, text: "" });

// `group` or `thread`: where it's asked. `onClose`: its button pressed again, or the poll asked.
export function NewPoll({ group, thread, onClose }: { group?: string; thread?: string; onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(() => Array.from({ length: POLL_MIN }, blank));
  const [times] = useState(() => closings());
  const [closes, setCloses] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const who = useLoad<{ threads: number; people: number; wakes: number; later: number }>(`/api/polls/voters?${group ? `group=${encodeURIComponent(group)}` : `thread=${encodeURIComponent(thread)}`}`).data;
  // Under a thread's conversation there's less room than it needs. In braces: Chrome's returns a promise, which React
  // would take for what to run as the form goes.
  useEffect(() => {
    form.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const filled = options.map((o) => o.text.trim()).filter(Boolean);
  const ready = !!question.trim() && filled.length >= POLL_MIN && !!who?.threads;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    if (who.wakes > ASK_TWICE && !sure) return setSure(true);
    setBusy(true);
    const r = await post("/api/polls", { question, options: filled, closes: closes || undefined, ...(group ? { group } : { thread }) });
    setBusy(false);
    if (!r.ok) return setSure(false);
    onClose();
    // The group's feed takes what's new at its top (lib/feed.ts), so the poll shows there at once.
    if (group) window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const addOption = () => {
    setOptions((list) => [...list, blank()]);
    requestAnimationFrame(() => [...(form.current?.querySelectorAll<HTMLInputElement>(".pn-opt input") || [])].at(-1)?.focus());
  };
  const cost = !who ? "" : !who.threads ? "No thread here can vote." : who.wakes ? `Wakes ${plural(who.wakes, "idle thread")}, one turn each.` : who.later === who.threads ? "Threads vote with their next message." : "";
  return (
    <form ref={form} className="pn" data-new-poll="" onSubmit={(e) => void send(e)} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <textarea rows={1} autoFocus value={question} maxLength={TITLE_MAX} aria-label="Question" placeholder="Question" onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
      <div className="pn-opts">
        {options.map((o, i) => (
          <label className="pn-opt" key={o.key}>
            <input value={o.text} maxLength={OPTION_MAX} aria-label={`Option ${i + 1}`} placeholder={`Option ${i + 1}`} onChange={(e) => setOptions((list) => list.map((x) => (x.key === o.key ? { ...x, text: e.target.value } : x)))} />
            {options.length > POLL_MIN ? (
              <button className="icon-btn" type="button" aria-label="Remove option" title="Remove option" onClick={() => setOptions((list) => list.filter((x) => x.key !== o.key))}>
                <Icon name="x" />
              </button>
            ) : null}
          </label>
        ))}
        {options.length < POLL_MAX ? (
          <button className="pn-add" type="button" onClick={addOption}>
            <Icon name="plus" />
            Add option
          </button>
        ) : null}
      </div>
      <div className="pn-bar">
        <PollButton on onClick={onClose} />
        <Opt
          label="Closes"
          value={closes}
          onChange={setCloses}
          face={
            <>
              <Icon name="clock" />
              <span className="opt-v">{times.find((t) => t.value === closes)?.label}</span>
            </>
          }
        >
          {times.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Opt>
      </div>
      <div className="pn-send">
        <span>{cost}</span>
        <button className="btn btn--dark" type="submit" disabled={!ready || busy}>
          {sure ? `Wake ${plural(who.wakes, "thread")}` : who?.threads ? `Ask ${plural(who.threads, "thread")}` : "Ask"}
        </button>
      </div>
    </form>
  );
}

// What opens the form, in a group's box and a thread's, and puts the box back.
export const PollButton = ({ on = false, onClick }: { on?: boolean; onClick: () => void }) => (
  <button className={`icon-btn${on ? " is-on" : ""}`} type="button" data-poll-new="" aria-label="Poll" title="Poll" aria-pressed={on} onClick={onClick}>
    <Icon name="bars" />
  </button>
);
