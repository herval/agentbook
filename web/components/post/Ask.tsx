// What a thread asks you, in its conversation (askBlock): a permission prompt, a call to an MCP server, an approval, a
// pick of one or several, a form (AskForm.tsx), a file, or words; and why it needs you when there's nothing to answer here (waitingElsewhere: a prompt elsewhere, or
// an API error that cut off its turn, cutOffLine, which an expired login is, loginExpired).
import { useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { drivenBy, typedIn, waits } from "../../lib/agents.ts";
import { pickFile, post, upload } from "../../lib/api.ts";
import type { Reply } from "../../lib/api.ts";
import { ago, clock, hueVars, plural, tooLong } from "../../lib/format.ts";
import { startDraft } from "../../lib/hooks.ts";
import { postPics } from "../../lib/markdown.ts";
import { pageHref, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { agentOf, threadRow, useApp, useThreadRecord } from "../../lib/store.ts";
import type { Message, Question, Thread } from "../../lib/types.ts";
import { seen, startedFrom } from "./util.tsx";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { ArtifactThumb } from "../artifacts/ArtifactThumb.tsx";
import { WordsBox } from "../WordsBox.tsx";
import { modesOf, switchesHere } from "../thread/switches.ts";
import { held } from "../../../plugin/shared/fallbacks.ts";
import { DismissAsk } from "../thread/DismissAsk.tsx";
import { Coded } from "../thread/Plain.tsx";
import { ContinueWith, FallbacksRefused, fallbacksRefused, noneLeft } from "./Fallback.tsx";
import { RetryButton, TurnRetryBox } from "../thread/TurnRetryBox.tsx";
import { SubFrom } from "../thread/SubFrom.tsx";
import { peekOf } from "../worktrees/PageText.tsx";
import { AskForm } from "./AskForm.tsx";
import { AskPage } from "./AskPage.tsx";
import { McpCall } from "./McpCall.tsx";
import { PlanSteps } from "./PlanSteps.tsx";
import { VaultAsk } from "./VaultAsk.tsx";
import { ANSWER_MAX, approvals } from "../../../plugin/shared/agent-answers.ts";
import { MCP_ALLOW, MCP_ALWAYS, MCP_ANSWERS, MCP_DENY } from "../../../plugin/shared/mcp-servers.ts";
import { RUN_ASKS } from "../../../plugin/shared/pipelines.ts";
import type { Mode } from "../../../plugin/shared/runtimes.ts";
import type { FormValue } from "../../../plugin/shared/types.ts";
import { secretName } from "../../../plugin/shared/vault.ts";

// A bare URL in plain text, without the punctuation, emphasis or quote that ends it.
const BARE_URL = /(^|[\s(*_~…<"'])(https?:\/\/[^\s<*"']*[^\s<.,;:!?)*_~"'])/g;
export function LinkUrls({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(BARE_URL)) {
    const at = m.index + m[1].length;
    out.push(text.slice(last, at));
    out.push(
      <a className="md-link" href={m[2]} target="_blank" rel="noopener" key={at}>
        {m[2]}
      </a>,
    );
    last = at + m[2].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

// An answer that waits for its machine says so, and for how long: past a minute, the question is still open.
const answerWaits = (r: Reply) => r?.ok && r.data?.queued && toast(r.data.offline ? `${r.data.waiting} is off: your answer arrives if ${r.data.waiting} is back within a minute.` : waits(r.data, "your answer arrives"));
type Answered = { value?: string; skip?: boolean; mode?: Mode; answers?: FormValue[] };
export const answerQ = (id: string, body: Answered) => post(`/api/questions/${encodeURIComponent(id)}/answer`, body).then((r) => (answerWaits(r), r));
// Whether its machine has it: an answer that waits for one may never get there, so the question can be answered again.
const landed = (r: Reply) => r.ok && !r.data?.queued;
// An answer in words, from a box. One that's too long, or that didn't get there, goes back in the box.
export const answerInWords = async (id: string, value: string): Promise<{ ok: boolean }> => {
  const over = tooLong("Answers", value, ANSWER_MAX);
  if (over) return toast(over), { ok: false };
  return { ok: landed(await answerQ(id, { value })) };
};
// An answer by a button: whether one is on its way, when they all wait, and what sends one.
export function useAnswering(id: string): [boolean, (body: Answered) => void] {
  const [sending, setSending] = useState(false);
  const send = async (body: Answered) => {
    setSending(true);
    const there = await answerQ(id, body).then(landed, (err) => (toast(err.message), false));
    if (!there) setSending(false);
  };
  return [sending, (body) => void send(body)];
}

// Your own words for a question, in the box a message is written in (WordsBox): what you write is kept as any draft is,
// on every card the question shows on, and stays until its machine has it. `other`: under answers to pick from. One
// that has a default starts with it.
export function AnswerBox({ q, other = false }: { q: Question; other?: boolean }) {
  const draft = `ask:${q.id}`;
  useLayoutEffect(() => startDraft(draft, other ? "" : q.default || ""), [draft]);
  return <WordsBox draft={draft} placeholder={other ? "Or your own answer" : "Your answer"} label={other ? "Your own answer" : "Your answer"} send={(value) => answerInWords(q.id, value)} />;
}

// What you've ticked of a question that takes several (S.multi), until you send them.
const useMulti = create<Record<string, string[]>>(() => ({}));

// What a question is about, as it is (the command, the message to send, the link to open), with its URLs as links:
// every kind of question shows it, not only a yes/no, and still once it's answered (Answered). A call to an MCP server
// is shown by its arguments' names; its `preview` is the same as JSON, for a page that doesn't know them. A change to your
// Vault, by the keys as they are now. A lead's plan, by its steps.
export const AskPreview = ({ q }: { q: Question }) =>
  q.mcp ? (
    <McpCall call={q.mcp} />
  ) : q.vault && !q.answered ? (
    <VaultAsk q={q} />
  ) : q.goal_steps?.length ? (
    <PlanSteps steps={q.goal_steps} />
  ) : q.preview ? (
    <pre className="cmd">
      <LinkUrls text={q.preview} />
    </pre>
  ) : null;
// What its agent says of it, in markdown, as in a reply. A permission prompt's is what a tool was given, so it stays word
// for word: the * of `rm *.log` is no emphasis. `onPage`: as AskBlock has it, where no file it names can open.
export function Detail({ q, onPage = false }: { q: Question; onPage?: boolean }) {
  const s = useThreadRecord(q.post);
  if (!q.detail) return null;
  if (q.kind === "permission") return <p className="ask-text">{q.detail}</p>;
  return <Markdown className="ask-text md" text={q.detail} peek={s && !onPage ? peekOf(s) : null} pics={postPics({ id: q.post })} from={q.post} />;
}
// An agent asks to publish an artifact of yours (server/api/public-site.ts): what it looks like.
function AskShot({ q }: { q: Question }) {
  const id = q.key?.startsWith("publish:page:") ? q.key.slice(13) : "";
  const p = useApp((s) => (id ? s.data?.pages?.find((x) => x.id === id) : undefined));
  return p?.kind === "artifact" ? (
    <a className="ask-shot" href={pageHref(p)} aria-label={p.title}>
      <ArtifactThumb p={p} />
    </a>
  ) : null;
}
// What a question offers to pick, as its buttons say and the answer it sends: a permission prompt's Allow and Deny,
// an MCP call's three, an approval's (Approve and Reject unless it named them), or its options.
export const choicesOf = (q: Question): { label: string; value: string; detail?: string | null }[] =>
  q.mcp
    ? MCP_ANSWERS.map((x) => ({ label: x, value: x }))
    : q.kind === "permission"
    ? [
        { label: "Allow", value: "allow" },
        ...(q.session ? [{ label: "Allow for this session", value: "session" }] : []),
        ...(q.always ? [{ label: "Always allow", value: "always" }] : []),
        { label: "Deny", value: "deny" },
      ]
    : q.kind === "approve"
      ? approvals(q).map((x) => ({ label: x, value: x }))
      : (q.options || []).map((o) => ({ label: o.label, value: o.label, detail: o.detail }));

// One of them on its card: what it says, and what that means.
export const Choice = ({ c }: { c: { label: string; detail?: string | null } }) => (
  <>
    <b>
      <Coded text={c.label} />
    </b>
    {c.detail && (
      <small>
        <Coded text={c.detail} />
      </small>
    )}
  </>
);

// What it wants to use, of a question that asks to use something: a permission prompt's tool, an MCP call's server. Its
// title ("Allow Bash?") is what its Allow and Deny say already.
export const usesOf = (q: Pick<Question, "kind" | "tool_name" | "mcp">): string => (q.mcp ? q.mcp.name : q.kind === "permission" ? q.tool_name || "a tool" : "");

// An approval of a pipeline's run, which waits for a yes or a no.
const isApproval = (q: Question): boolean => !!q.key?.startsWith(RUN_ASKS);
// Whether you can leave one unanswered: not one with a Deny (a permission prompt, an MCP call) or a Keep (a change to your
// Vault), nor a run's approval.
export const skippable = (q: Question): boolean => !usesOf(q) && !isApproval(q) && !(q.vault && q.kind === "approve");

// Whether a permission can be allowed with Auto: on a thread in Ask that can be switched to Auto, so the prompts it would
// ask next, it doesn't.
export function useAllowAuto(q: Question | null): boolean {
  const full = useThreadRecord(q?.post || "");
  return q?.kind === "permission" && !!full && full.mode === "ask" && switchesHere(full) && modesOf(full).includes("auto");
}

// Where a thread runs, once the page knows: a subthread's or a step's row doesn't say (server/side.ts's ROW).
const placeOf = (s: Parameters<typeof drivenBy>[0], by?: string) => (by && !s?.rt ? "" : drivenBy(s)?.name || typedIn(s));
// What a yes its agent can keep covers, which is more than what the card shows: said wherever there's a button for one.
export function useCovers(q: Question, by?: string): string {
  const place = placeOf(useThreadRecord(q.post), by);
  if (q.kind !== "permission") return "";
  const all = (what: string) => `every “${what}”`;
  const at = place && ` in ${place}`;
  if (q.session && q.session === q.always) return `Allow for this session and Always allow cover ${all(q.always)}${at}`;
  return [q.session && `Allow for this session covers ${all(q.session)}`, q.always && `Always allow covers ${all(q.always)}${at}`].filter(Boolean).join(". ");
}

// `by`: who asks, by name, where nothing around it says so (a compact row's box, for a guest's or a subthread's).
// `onPage`: on the web page it's about (extension/card.tsx), where it's answered for this once, and a key, a file or a
// form goes through agentbook.
export function AskBlock({ q, by, onPage = false }: { q: Question; by?: string; onPage?: boolean }) {
  const s = useThreadRecord(q.post);
  const picked = useMulti((m) => m[q.id]) || [];
  const [sending, send] = useAnswering(q.id);
  const place = placeOf(s, by);
  const covers = useCovers(q, by);
  const elsewhere = place && s?.rt?.kind !== "background" ? `Also waiting in ${place}` : "";
  const hint = q.default && q.until ? <p className="poll-note">If you don't answer by {clock(q.until)}, it goes with “{q.default}”.</p> : null;
  const answer = (value: string, mode?: Mode) => send({ value, ...(mode ? { mode } : {}) });
  const toAuto = useAllowAuto(q) && !onPage;
  const page = q.web && !onPage ? <AskPage page={q.web} /> : null;
  const detail = <Detail q={q} onPage={onPage} />;
  let body: ReactNode;
  if (q.fields && isApproval(q) && !onPage) {
    // Only the run has the signed routes and the evidence for each.
    body = <div className="ask-acts"><a className="btn btn--dark" href={threadHref(q.post)}>Open choices</a></div>;
  } else if (onPage && (q.kind === "secret" || q.vault || q.kind === "file" || q.fields)) {
    body = (
      <>
        {detail}
        {q.vault ? null : <AskPreview q={q} />}
        <div className="ask-acts">
          <a className="btn btn--dark" href={threadHref(q.post)}>
            Open in agentbook
          </a>
        </div>
      </>
    );
  } else if (q.kind === "permission") {
    body = (
      <>
        {detail}
        <AskPreview q={q} />
        <div className="ask-acts">
          <button className="btn btn--dark" type="button" onClick={() => answer("allow")}>
            Allow
          </button>
          {toAuto && (
            <button className="btn" type="button" data-allow-auto="" title="Allow this, and switch the thread to Auto: it stops asking about steps that aren't risky" onClick={() => answer("allow", "auto")}>
              Allow + Auto
            </button>
          )}
          {q.session && !onPage && (
            <button className="btn" type="button" onClick={() => answer("session")}>
              Allow for this session
            </button>
          )}
          {q.always && !onPage && (
            <button className="btn" type="button" onClick={() => answer("always")}>
              Always allow
            </button>
          )}
          <button className="btn" type="button" onClick={() => answer("deny")}>
            Deny
          </button>
          {!onPage && (covers || elsewhere) && <span className="muted">{covers || elsewhere}</span>}
        </div>
      </>
    );
  } else if (q.mcp) {
    body = (
      <>
        <AskPreview q={q} />
        <div className="ask-acts">
          <button className="btn btn--dark" type="button" onClick={() => answer(MCP_ALLOW)}>
            {MCP_ALLOW}
          </button>
          {!onPage && (
            <button className="btn" type="button" onClick={() => answer(MCP_ALWAYS)}>
              {MCP_ALWAYS}
            </button>
          )}
          <button className="btn" type="button" onClick={() => answer(MCP_DENY)}>
            {MCP_DENY}
          </button>
          {!onPage && (
            <span className="muted">
              {MCP_ALWAYS} covers <code>{q.mcp.tool}</code> for every agent
            </span>
          )}
        </div>
      </>
    );
  } else if (q.kind === "approve") {
    body = (
      <>
        {onPage ? null : <AskShot q={q} />}
        {detail}
        <AskPreview q={q} />
        <div className="ask-acts">
          {choicesOf(q).map((c, i) => (
            <button className={i ? "btn" : "btn btn--dark"} type="button" key={c.value} onClick={() => answer(c.value)}>
              <Coded text={c.label} />
            </button>
          ))}
        </div>
        {hint}
      </>
    );
  } else if (q.kind === "choice") {
    body = (
      <>
        {detail}
        <AskPreview q={q} />
        <div className="poll">
          {q.options.map((o) => (
            <button className="poll-opt" type="button" key={o.label} onClick={() => answer(o.label)}>
              <Choice c={o} />
              {q.default === o.label && <span className="pick">Default</span>}
            </button>
          ))}
        </div>
        {hint}
      </>
    );
  } else if (q.kind === "multi") {
    const on = new Set(picked);
    body = (
      <>
        {detail}
        <AskPreview q={q} />
        <div className="poll poll--multi">
          {q.options.map((o) => (
            <button
              className={`poll-opt${on.has(o.label) ? " is-on" : ""}`}
              type="button"
              key={o.label}
              aria-pressed={on.has(o.label)}
              onClick={() => useMulti.setState((m) => ({ [q.id]: on.has(o.label) ? (m[q.id] || []).filter((x) => x !== o.label) : [...(m[q.id] || []), o.label] }))}
            >
              <Choice c={o} />
            </button>
          ))}
        </div>
        <div className="ask-acts">
          <button className="btn btn--dark" type="button" disabled={!on.size} onClick={() => on.size && answer(picked.join(", "))}>
            Send {on.size ? plural(on.size, "choice") : "your choices"}
          </button>
          <span className="muted">Pick any that apply.</span>
        </div>
      </>
    );
  } else if (q.fields) {
    body = (
      <>
        {detail}
        <AskForm q={q} send={(answers) => answerQ(q.id, { answers }).then(landed)} />
      </>
    );
  } else if (q.kind === "secret") {
    body = <SecretAsk q={q} />;
  } else if (q.kind === "file") {
    body = (
      <>
        {detail}
        <AskPreview q={q} />
        <div className="ask-acts">
          <button className="btn btn--dark" type="button" onClick={() => pickFile((file) => upload(file, { question: q.id }))}>
            <Icon name="clip" />
            Choose a file
          </button>
        </div>
        {hint}
      </>
    );
  } else {
    body = (
      <>
        {detail}
        <AskPreview q={q} />
        <AnswerBox q={q} />
        {hint}
      </>
    );
  }
  const uses = usesOf(q);
  const approval = isApproval(q);
  const flag = approval ? "Approval" : uses ? `${by ? `${by} wants` : "Wants"} to use ${uses}` : `${by ? `${by} asks` : "Asks"} you${q.kind === "secret" ? " for a key" : ""}`;
  return (
    <div className={`ask${sending ? " is-sending" : ""}`} data-ask={q.id}>
      <p className="ask-flag">
        <Icon name="hand" />
        {flag}
        <span className="muted">{ago(q.asked)}</span>
        {skippable(q) && (
          <button className="ask-skip" type="button" onClick={() => send({ skip: true })}>
            Skip
          </button>
        )}
      </p>
      {(!uses || (q.mcp && q.sub) || page) && (
        <p className="ask-q">
          {q.sub && <SubFrom parent={q.post} sub={q.sub} />}
          {uses ? null : <Coded text={q.title} />} {page}
        </p>
      )}
      {body}
      {/* Claude's questions take an answer of your own too, as its terminal prompt does. */}
      {q.other && (q.kind === "choice" || q.kind === "multi") && <AnswerBox q={q} other />}
    </div>
  );
}

// A key an agent asked for (ab_ask, kind "secret"): what you paste goes into your Vault under the name it asked for
// (server/api/vault.ts's /secret), never into the question or the thread, and the agent hears only that it's there.
// The box is read as it's sent and emptied; nothing keeps the value. One you have already, it asks before replacing,
// unless a new value is what the agent asked for (ab_vault's replace).
function SecretAsk({ q }: { q: Question }) {
  const name = secretName(q.key);
  const [state, setState] = useState<"" | "sending" | "exists">("");
  const over = state === "exists" || !!q.vault;
  const send = async (e: React.FormEvent<HTMLFormElement>, replace = false) => {
    e.preventDefault();
    const box = e.currentTarget.querySelector<HTMLInputElement>("input[type=password]");
    const value = box?.value || "";
    if (!value.trim() || state === "sending") return;
    setState("sending");
    const r = await post<{ code?: string }>(`/api/questions/${encodeURIComponent(q.id)}/secret`, { value, replace }, { quiet: true });
    if (r.ok) {
      if (box) box.value = "";
      answerWaits(r);
      return;
    }
    if (r.data.code === "exists") return setState("exists");
    setState("");
    toast(r.data.error || "That key wasn't saved.");
  };
  return (
    <>
      <Detail q={q} />
      {q.vault ? <VaultAsk q={q} /> : null}
      <form className="ask-form ask-secret" onSubmit={(e) => send(e, over)} autoComplete="off">
        {q.vault ? null : (
          <label className="ask-secret-name">
            <Icon name="lock" />
            <code>{name}</code>
          </label>
        )}
        <input type="password" name="value" placeholder={q.vault ? "Paste the new value" : "Paste the key"} aria-label={`The value of ${name}`} autoComplete="new-password" spellCheck={false} disabled={state === "sending"} onInput={() => state === "exists" && setState("")} />
        <button className="btn btn--dark" type="submit" disabled={state === "sending"}>
          {state === "sending" ? "Saving…" : over ? "Replace" : "Save to Vault"}
        </button>
      </form>
      <p className="poll-note">{state === "exists" ? `${name} is in your Vault already. Replace writes over the old value.` : "Saved in your Vault. The agent never sees the value."}</p>
    </>
  );
}

// A question still open, or a prompt it waits on elsewhere, as the agent's turn in the conversation.
export const InConvo = ({ thread: s, children }: { thread: Pick<Thread, "agent">; children: ReactNode }) => (
  <div className="cmt cmt-agent cmt-open" style={hueVars(s.agent)}>
    <Avatar agent={s.agent} size="av--sm" />
    <div className="cmt-wide">{children}</div>
  </div>
);
// Where a question goes in the conversation: under the first message its agent wrote after asking it, if it was
// still open then and you hadn't written since. Agents ask, then end their turn summing up what the question is
// about, and the question reads under that, as what it leads to. One the agent waits on (Claude's own questions,
// a permission prompt) is answered before it writes again, and stays where it was asked. A file it sent isn't
// something it wrote. Listed after the messages, the sort keeps it under the one it goes with.
export function askSpot(q: Question, messages: Message[]): string {
  const next = messages.reduce<Message | null>((a, m) => (m.at > q.asked && (m.from === "human" || m.text) && (!a || m.at < a.at) ? m : a), null);
  return next && next.from !== "human" && (!q.answered || q.answered > next.at) ? next.at : q.asked;
}
export const askerOf = (q: Question, s: Thread): Thread => (q.post === s.id ? s : { ...s, agent: (s.guests || []).find((g) => g.id === q.post)?.agent ?? s.agent });
// The questions of a thread's conversation: its own, those its guests ask, and those a guest that left had answered.
export function threadQs(s: Thread, qs: Question[]): Question[] {
  const on = new Set((s.guests || []).filter((g) => !seen(g).removed).map((g) => g.id));
  const was = new Set((s.guests || []).map((g) => g.id));
  return qs.filter((q) => q.post === s.id || on.has(q.post) || (was.has(q.post) && q.answered));
}

// A session that needs you, with nothing to answer here: it waits in a prompt of its own (say where), or an API
// error stopped its turn (cutOffLine says which). One whose turn ended saying it needs you or is blocked (`asking`)
// says what in that reply, with replies to pick.
export function WaitingElsewhere({ thread: s }: { thread: Thread }) {
  if (s.mine === false) return null;
  if (s.effective !== "needs" || s.failed)
    return (
      <>
        <CutOffLine thread={s} />
        <FallbacksRefused s={s} />
      </>
    );
  if (seen(s).asking) return null;
  const bg = s.rt?.kind === "background";
  const where = bg ? "It's waiting in Claude Code's own prompt, which only a terminal reaches." : drivenBy(s) ? `It's waiting in ${drivenBy(s).name}.` : "It's waiting in its terminal.";
  return (
    <div className="ask">
      <p className="ask-flag">
        <Icon name="hand" />
        {s.doing || "Waiting for you"}
      </p>
      <p className="ask-text">{where}</p>
    </div>
  );
}
// Whether WaitingElsewhere draws anything, so the card leaves out its place in the conversation when it doesn't.
export const waitsElsewhere = (s: Thread) => s.mine !== false && (s.effective !== "needs" || s.failed ? cutsOff(s) || fallbacksRefused(s).length > 0 : !seen(s).asking);

// A turn an API error cut off (the network dropped, the computer slept mid-reply): its machine picks it up again once
// Claude's API answers (`pickup`: when it next tries), and writing to it picks it up now. One that time won't fix
// needs you: an expired login, its machine picks up once you've signed in again (`pickup` "login"), and one in a
// terminal, once you write to it; its account, once you write to it; a usage limit or a refused request, once you
// write to it or press Retry.
const ACCOUNT_ERRORS = new Set(["oauth_org_not_allowed", "account_on_hold", "verification_required", "billing_error"]);
// Codex says so in its reply, whose box has the same buttons (Bubble.tsx).
const inReply = (s: Thread) => agentOf(s.agent).kind === "codex" && ["rate_limit", "authentication_failed"].includes(s.failed?.error);
// A step of a pipeline's run says so on the run, where the way on is.
const cutsOff = (s: Thread) => !(!s.failed || held(s.fallback) || inReply(s) || s.busy || s.state === "done" || s.offline || s.effective === "working" || startedFrom(s)?.pipeline);
export function CutOffLine({ thread: s }: { thread: Thread }) {
  if (!cutsOff(s)) return null;
  const why = s.failed.text || "An API error ended its turn";
  const error = s.failed.error;
  const picking = !!s.pickup && Date.parse(s.pickup) <= Date.now();
  // Retry picks it up now, whatever cut it off, in the background (one in a terminal is written to there).
  const retry = s.mine !== false && !picking && (s.rt?.kind === "background" || s.asleep);
  const pickup = () => post(`/api/sessions/${encodeURIComponent(s.id)}/pickup`, {});
  if (s.effective === "needs") {
    const said = why.replace(/\.$/, "");
    if (error === "authentication_failed") return <LoginExpired thread={s} />;
    if (ACCOUNT_ERRORS.has(error)) return <AskNote flag="Your Claude account needs you" icon="alert" text={`Claude Code couldn't reply: ${said}. Fix your Anthropic account, then write to the thread to go on.`} children={<DismissRow s={s} />} />;
    const limit = error === "rate_limit";
    const how = picking ? "Going on now." : `${retry ? "Press Retry or write" : "Write"} to the thread to go on${limit ? ", once the limit has reset" : ""}.`;
    return <TurnRetryBox key={s.failed.at} title={limit ? "Usage limit" : `${agentOf(s.agent).kind === "codex" ? "Codex" : "Claude"} stopped this turn`} text={`${said}. ${how}${noneLeft(s)}`} onRetry={retry ? pickup : undefined} first={<ContinueWith s={s} />} more={<DismissAsk s={s} className="btn btn--line btn--sm" />} />;
  }
  const none = s.pickup ? "" : noneLeft(s);
  const next = !s.pickup ? `write to the thread to go on${none && `.${none}`}` : picking ? "going on now" : `goes on at ${clock(s.pickup)}`;
  return (
    <div className="live live--cut" title={why}>
      <Icon name="alert" />
      <b>{why.split(/(?<=\.)\s/)[0]}</b>
      <span className="muted live-n">{next}</span>
      {retry && (
        <span className="live-acts">
          {!s.pickup && <ContinueWith s={s} />}
          <RetryButton key={s.failed.at} onRetry={pickup} />
        </span>
      )}
    </div>
  );
}
// Dismiss, under a note with nothing else to press.
const DismissRow = ({ s }: { s: Thread }) => (
  <div className="ask-acts">
    <ContinueWith s={s} />
    <DismissAsk s={s} className="btn btn--line btn--sm" />
  </div>
);
// A note in a question's frame: what, and why.
function AskNote({ flag, icon, text, children }: { flag: string; icon: "alert" | "check" | "hand"; text: ReactNode; children?: ReactNode }) {
  return (
    <div className="ask">
      <p className="ask-flag">
        <Icon name={icon} />
        {flag}
      </p>
      <p className="ask-text">{text}</p>
      {children}
    </div>
  );
}

// Claude Code's expired login, signed in again from here (cli/claude-signin.ts, through /claude-login): Sign in gets
// a link to claude.ai from the thread's machine, you sign in there wherever you are, and paste back the code it shows
// you. Kept per machine, so every thread that login cut off shows the same link: { url, at, sending } while there's
// a link (its machine ends it after 10 minutes), { done } once it's signed in.
const useSignins = create<Record<string, { url?: string; at?: number; sending?: boolean; done?: number; starting?: boolean }>>(() => ({}));
const SIGNIN_LINK_MS = 9 * 60e3;
export function LoginExpired({ thread: s }: { thread: Thread }) {
  const si = useSignins((x) => (s.machine ? x[s.machine] : undefined));
  const [code, setCode] = useState("");
  const on = s.machine ? ` on ${s.machine}` : "";
  const auto = s.pickup === "login";
  const can = s.mine !== false && !!s.machine && !s.cloud;
  const m = s.machine || "";
  const set = (v: Record<string, unknown> | null) => useSignins.setState((x) => (v ? { ...x, [m]: { ...x[m], ...v } } : Object.fromEntries(Object.entries(x).filter(([k]) => k !== m))));
  // Signed in, its machine picks it up a moment later (`pickup` turns from "login" to when); one in a terminal waits.
  if (can && si?.done && si.done > Date.parse(s.failed?.at || "0"))
    return (
      <AskNote flag="Signed in" icon="check" text={`Claude Code${on} is signed in again. ${s.pickup ? "The thread goes on now." : "Write to the thread to go on."}`} />
    );
  if (can && si?.url && Date.now() - si.at < SIGNIN_LINK_MS) {
    // The code claude.ai showed: its machine's Claude Code finishes signing in with it, and the threads that login cut
    // off are picked up. A whole code it didn't take uses its link up; part of one doesn't, so it stays to be fixed.
    const send = async (e: React.FormEvent) => {
      e.preventDefault();
      const c = code.trim();
      if (!c || si.sending) return;
      set({ sending: true });
      (document.activeElement as HTMLElement | null)?.blur();
      const r = await post<{ ended?: boolean }>(`/api/sessions/${encodeURIComponent(s.id)}/claude-login`, { step: "code", code: c });
      if (r.ok) {
        useSignins.setState((x) => ({ ...x, [m]: { done: Date.now() } }));
        toast(`Claude Code on ${m} is signed in again.`);
      } else if (r.data.ended) {
        setCode("");
        set(null);
      } else set({ sending: false });
    };
    return (
      <AskNote flag="Sign in to Claude" icon="alert" text={`Sign in to claude.ai with the account Claude Code${on} should use, then paste the code it shows you here.`}>
        <div className="ask-acts">
          <a className="btn btn--line btn--sm" href={si.url} target="_blank" rel="noopener noreferrer">
            <Icon name="external" />
            Open claude.ai
          </a>
          <button className="ask-skip" type="button" onClick={() => set(null)}>
            Cancel
          </button>
        </div>
        <form className="ask-form" onSubmit={send}>
          <input type="text" name="code" placeholder="Paste the code" aria-label="The code claude.ai shows you" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} disabled={si.sending} value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn btn--dark" type="submit" disabled={si.sending}>
            {si.sending ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </AskNote>
    );
  }
  if (!can)
    return (
      <AskNote
        flag="Login expired"
        icon="alert"
        text={
          <>
            Claude Code's login expired. Sign in again{on}: <code>/login</code> in any Claude Code session, or <code>claude auth login</code> in a terminal. {auto ? "The thread goes on once you have." : "Then write to the thread to go on."}
            {noneLeft(s)}
          </>
        }
      >
        <DismissRow s={s} />
      </AskNote>
    );
  // Sign in on a Login expired card: its machine starts signing Claude Code in, and the card shows the link.
  const start = async () => {
    set({ starting: true });
    const r = await post<{ url: string }>(`/api/sessions/${encodeURIComponent(s.id)}/claude-login`, { step: "start" });
    if (r.ok) useSignins.setState((x) => ({ ...x, [m]: { url: r.data.url, at: Date.now() } }));
    else set({ starting: false });
  };
  return (
    <AskNote
      flag="Login expired"
      icon="alert"
      text={
        <>
          Claude Code's login{on} expired. Sign in here, or with <code>/login</code> in any Claude Code session there{auto ? ", and the thread goes on" : ", then write to the thread to go on"}.{noneLeft(s)}
        </>
      }
    >
      <div className="ask-acts">
        <button className="btn btn--dark btn--sm" type="button" disabled={si?.starting} onClick={start}>
          <Icon name="key" />
          <span>{si?.starting ? "Getting a link…" : "Sign in"}</span>
        </button>
        <ContinueWith s={s} className="btn--line" />
        <DismissAsk s={s} className="btn btn--line btn--sm" />
      </div>
    </AskNote>
  );
}
export const threadOfQ = (q: Question) => threadRow(q.post);
