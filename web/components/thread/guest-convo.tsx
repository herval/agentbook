// A question answered (or closed), in the conversation (Convo, the talk page, a page's bar): the question as it was
// asked, with what you picked or said. Ported from the old page's answered().
import { withLead } from "../../../plugin/shared/goals.ts";
import { agentName, threadName, typedIn } from "../../lib/agents.ts";
import { clock, hueVars } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { agentOf, threadRow } from "../../lib/store.ts";
import type { Question, Thread } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { FormSaid } from "../post/AskForm.tsx";
import { AskPreview, Choice, choicesOf, Detail, usesOf } from "../post/Ask.tsx";
import { Coded } from "./Plain.tsx";

// The thread that leads the one that asked, and has the question first (plugin/shared/goals.ts).
const leadName = (q: Question) => {
  const t = threadRow(q.lead);
  return t ? threadName(t) : "the thread that leads this one";
};
// Who it asked: that one, while it has the question, and once it answered.
const askedWhom = (q: Question) => (withLead(q) || (q.lead && q.agent === leadName(q)) ? leadName(q) : "you");
// How long one that expired was there to answer.
const waited = (q: Question) => {
  const s = Math.round((Date.parse(q.answered) - Date.parse(q.asked)) / 1000);
  return s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`;
};
// Why it closed with no answer of yours.
export const closedBy = (q: Question, s: Thread) =>
  q.by === "skipped" ? "You skipped this" : q.by === "terminal" ? `Answered in ${typedIn(s)}` : q.by === "gone" ? "Closed when the agent finished" : q.by === "stopped" ? "Closed when you stopped the agent" : q.by === "archived" ? "Closed when you archived the thread" : q.by === "comment" ? "You sent a message instead" : q.by === "replaced" ? "Asked again" : withLead(q) ? `Asked ${leadName(q)}` : q.by === "timeout" ? `Expired after ${waited(q)}. ${agentOf(s.agent).name} took that as Deny.` : q.by === "expired" ? `Left to ${typedIn(s)} after a day` : "Closed";

// Whether you picked this one: several at once are sent joined by ", " (AskBlock).
export const isPicked = (q: Question, value: string) => q.value != null && (q.value === value || (q.kind === "multi" && `, ${q.value}, `.includes(`, ${value}, `)));

export function Answered({ q, s }: { q: Question; s: Thread }) {
  const choices = choicesOf(q);
  const uses = usesOf(q);
  const picked = choices.filter((c) => isPicked(q, c.value));
  // Who picked it, on the option picked: you, an agent of yours you named the thread to (ab_answer), the default when time
  // ran out, a switch to Full access that let through what it was asking, or you with Allow + Auto.
  const note = q.agent ? `${q.agent} picked this` : q.by === "default" ? "Default, when time ran out" : q.by === "mode" ? "Full access allowed this" : q.mode ? `You picked this, with ${q.mode === "auto" ? "Auto" : q.mode}` : "You picked this";
  // What it got that isn't one of them: your own words, an agent's, a file's name; or why it closed without an answer.
  const said = q.value != null && !picked.length ? <><b>{plainMentions(q.value)}</b>{q.agent ? <span className="muted"> {q.agent} answered</span> : null}</> : q.value == null && !withLead(q) ? <span className="muted">{closedBy(q, s)}</span> : null;
  return (
    <div className="cmt cmt-agent" style={hueVars(s.agent)} data-answered={q.id}>
      <Avatar agent={s.agent} size="av--sm" />
      <div className="cmt-wide">
        <div className="cmt-bub cmt-ask">
          <b>
            {agentName(s.agent, s.label)} <span className="via">{uses ? `wanted to use ${uses}` : `asked ${askedWhom(q)}`}</span>
          </b>
          {/* The title of one to use something (“Allow Bash?”) is what its Allow and Deny say, as on the open one. */}
          {!uses && (
            <p>
              <Coded text={q.title} />
            </p>
          )}
          {/* What it said of it and the command (the message, the amount) it showed; a routine's OK keeps its code to
              the routine's page. */}
          {!q.routine && (
            <>
              <Detail q={q} />
              <AskPreview q={q} />
            </>
          )}
          {/* One its agent stopped waiting for has none left to pick. */}
          {choices.length > 0 && q.by !== "timeout" && (
            <div className={`poll${uses || q.kind === "approve" ? " poll--pair" : ""}`}>
              {choices.map((c) => {
                const on = isPicked(q, c.value);
                return (
                  <span className={`poll-opt${on ? " is-picked" : ""}`} key={c.value}>
                    <Choice c={c} />
                    {on && <span className="pick">{note}</span>}
                  </span>
                );
              })}
            </div>
          )}
          {q.answers ? <FormSaid q={q} /> : said && <p className="answer">{said}</p>}
        </div>
        <div className="cmt-meta">
          <span>{clock(q.asked)}</span>
        </div>
      </div>
    </div>
  );
}
