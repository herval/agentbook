// "Ask for a change", at the foot of the editor: an agent changes the pipeline, in a private thread of its own
// (plugin/cli/pipelines/asks.ts), and what comes back is one more change to it, with one Undo. The next words go to
// the same thread. Its threads are archived once the edit is over.
import { useEffect, useState } from "react";
import type { Draft, PipelineAsk } from "../../../plugin/shared/pipeline-draft.ts";
import { ASKED } from "../../../plugin/shared/pipelines.ts";
import { post } from "../../lib/api.ts";
import { tooLong } from "../../lib/format.ts";
import { getDraft, setDraft } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { RunFace } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { WordsBox } from "../WordsBox.tsx";
import { request, runId, sent, useCommand, useReads, whole, type Location } from "./data.ts";
import { howSays } from "./how.tsx";
import { adopt, done, type Done } from "./steps.ts";
import { Face, whoOf } from "./who.tsx";

// What was asked in an edit, kept with it (Editor.tsx). `now`: the one still to be answered, with its words. `last`: the
// one whose thread takes the next. `threads`: all of theirs.
export type Asked = { now?: { id: string; words: string }; last?: string; threads: string[] };
// How the last one went: the pipeline it made, and what it did to it; or the agent's words; or why there's no answer.
type Told = { draft?: Draft; done?: Done[]; said?: string; error?: string };

const WORDS = 6000;
// The changes said one by one. More than that, the row shows.
const SAID = 3;

// How its machine starts one (asks.ts there): on its own model, only reading.
const ASKS = { model: "", effort: "low", mode: "plan" as const };
// Claude Code where the machine has one, else Codex.
const asker = (loc: Location) => ASKED.map((h) => loc.source.agents.find((a) => a.harness === h)).find(Boolean);

type Props = {
  loc: Location; page: string; path: string; revision: string; draft: Draft; was: Draft | null;
  asked: Asked; keep: (asked: Asked) => void; apply: (next: Draft, sel?: string) => void; undo: () => void;
};
export function useAsk({ loc, page, path, revision, draft, was, asked, keep, apply, undo }: Props) {
  const agent = asker(loc);
  const box = `pipeline:${[loc.workspace, loc.source.machine, loc.source.folder, page].join(":")}`;
  const [told, tell] = useState<Told>({});
  const { send, error } = useCommand(loc);
  const { now, last, threads } = asked;
  const { answers } = useReads<{ ask: PipelineAsk }>(now ? [request(loc, "ask", { id: now.id })] : [], ({ ask }) => (ask.status === "working" ? 1500 : 0));
  const answer = now && answers[0]?.data?.ask;
  const thread = answer?.post;

  function over(next: Told, again = !!next.error) {
    tell(next);
    keep({ last: now.id, threads: [...new Set([...threads, thread])].filter(Boolean) });
    if (again && !getDraft(box)) setDraft(box, now.words);
  }
  useEffect(() => {
    if (!answer || answer.status === "working") return;
    if (answer.status === "lost") return over({ error: `agentbook restarted on ${loc.source.machine}. Ask again.` });
    if (answer.error) return over({ error: answer.error });
    if (!answer.draft) return over({ said: answer.said || "Nothing changed." });
    const next = adopt(whole(answer.draft), draft, was);
    const all = done(next, draft);
    apply(next, all.find((x) => x.at)?.at);
    over({ draft: next, done: all });
  }, [answer?.status]);

  async function ask(text: string) {
    const input = plainMentions(text);
    const long = tooLong("Requests", input, WORDS);
    if (long) return toast(long), { ok: false };
    const start = async (after?: string) => {
      const id = runId();
      const r = await send({ action: "ask", id, version: 0, agent: agent.id, path, revision, draft: sent(loc, draft), input, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(after ? { after } : {}) });
      return r && { ...r, id };
    };
    tell({});
    let r = await start(last);
    // Its thread is gone, so this one starts another.
    if (r?.gone) r = await start();
    if (r) keep({ last, threads, now: { id: r.id, words: text } });
    return { ok: !!r };
  }
  function stop() {
    void send({ action: "stop", id: now.id, version: 0, agent: agent.id, path, revision });
    over({}, true);
  }
  // The edit is over, saved or not.
  function end() {
    if (now) stop();
    setDraft(box, "");
    for (const id of new Set([...threads, thread])) if (id) void post(`/api/sessions/${encodeURIComponent(id)}/flag`, { archived: true }, { quiet: true });
  }

  const wrong = (now && answers[0]?.error) || error || told.error;
  const changed = !now && told.draft === draft ? told.done : undefined;
  const said = wrong ? <span className="pipe-error">{wrong}</span>
    : now ? <span>{thread ? <a href={threadHref(thread)}>Working</a> : "Working"}</span>
      : changed ? <span>{changed.slice(0, SAID).map((x, i) => <Said key={i} {...x} />)}{changed.length > SAID && <span>{changed.length - SAID} more</span>}</span>
        : told.said && <span>{told.said}</span>;
  return {
    asking: !!now, end,
    foot: agent && <div className="pw-askbox">
      {said && <div className="pw-did" role="status">
        {wrong ? <Icon name="alert" /> : <Face who={whoOf(loc, agent.harness)} />}
        {said}
        {now && !wrong && <i className="pulse" />}
        {now ? <button className="btn btn--sm" type="button" onClick={stop}><Icon name="stop" />Stop</button>
          : changed && <button className="btn btn--sm" type="button" onClick={undo}><Icon name="undo" />Undo</button>}
      </div>}
      {/* One at a time: another would leave this one's thread to nobody. */}
      <div inert={!!now}>
        <WordsBox draft={box} placeholder="Ask for a change" label="Ask for a change" send={ask}>
          <div className="launch-opts chips"><span className="opt opt--static"><RunFace {...howSays({ ...ASKS, agent: agent.page })} /></span></div>
        </WordsBox>
      </div>
    </div>,
  };
}

const Said = ({ did, name, after, to }: Done) => <span>
  {did} <b>{name}</b>{after && <> after <b>{after}</b></>}{to && (did === "Renamed" ? <> to <b>{to}</b></> : `: ${to}`)}
</span>;
