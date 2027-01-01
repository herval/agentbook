// A pipeline's run on its thread: its row of faces with how far it got (Row.tsx), on its feed card, over its conversation
// and in the strip that stays at the top as you scroll past that; how it's going, how long it's been at work, and its
// buttons.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { PipelineCourse } from "../../../plugin/shared/pipelines.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { machineOf, postOwner } from "../../lib/agents.ts";
import { dur } from "../../lib/format.ts";
import { useNow } from "../../lib/hooks.ts";
import { pipelinesHref, routineHref, threadPageHref } from "../../lib/route.ts";
import type { Question, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { StopButton } from "../thread/Live.tsx";
import { Since } from "../Time.tsx";
import { GoOn, roomy, whyFailed } from "./control.tsx";
import { labels } from "./data.ts";
import { Row } from "./Row.tsx";
import type { Face } from "./Row.tsx";
import { brief, placed, standing, stepPost, tabOf, total, ways, withBacks } from "./row.ts";
import type { Size, Stop } from "./row.ts";
import { RunAgain } from "./RunDialog.tsx";

export type Run = Thread & { pipeline: PipelineCourse };
// Whether a thread is a run, with its steps to draw: a list's row of one has only the pipeline's name.
export const isRun = <T extends Thread | ThreadDetail>(s: T | null | undefined): s is T & { pipeline: PipelineCourse } => !!(s?.pipeline as PipelineCourse | undefined)?.stages;

// Its pipeline, with the agents of the machine it runs on: its owner's to open. One from before agentbook kept pipelines
// says which file it was read from.
export function pipelineHref(s: Thread): string | null {
  const { workspace, folder, pipeline, path } = (s.pipeline || {}) as PipelineCourse;
  if (s.mine !== false && pipeline?.startsWith("routine:")) return routineHref(pipeline.slice(8)) + "?view=edit";
  const at = { machine: machineOf(s), folder };
  return s.mine === false ? null : pipeline ? pipelinesHref({ pipeline, ...at }) : path ? pipelinesHref({ workspace, path, ...at }) : null;
}
// Who approves on one: you, or whose run it is.
export const approver = (s: Thread) => (s.mine === false ? `@${postOwner(s)}` : "You");
export const ApproverAvatar = ({ s, size = "" }: { s: Thread; size?: string }) => (s.mine === false ? <PersonAvatar who={postOwner(s)} size={size} /> : <YouAvatar size={size} />);
export const doer = (agent: string | null | undefined) => (agent ? agentOf(agent).name : "Private agent");
// The step a run's subthread has, by name.
export function stepNamed(s: Thread, post: string): string | undefined {
  const c = s.pipeline as PipelineCourse | undefined;
  const v = c?.visits?.findLast((x) => x.post === post);
  return v && c.stages.find((x) => x.stage === v.stage)?.name;
}
// What the step at work asks you on its own thread, as whether a command may run: the run waits for that too.
const NONE: Question[] = [];
export function useAsks(s: Run): Question[] {
  const post = s.pipeline.status === "running" && s.mine !== false ? s.pipeline.visits.at(-1).post : null;
  const all = useApp((st) => st.data?.questions);
  return post && all ? all.filter((q) => q.post === post && !q.answered) : NONE;
}

interface Open {
  // The face that's open, by its key (row.ts), "" for the run's own.
  at?: string;
  // On the run, keep approvals and steps without threads in place.
  pick?: (key: string) => void;
}
export function RunRow({ s, size, tip, ...open }: Open & { s: Run; size: Exclude<Size, "edit">; tip?: boolean }) {
  const c = s.pipeline;
  const whole = withBacks(c, placed(c));
  const how = standing(c, whole);
  const asks = useAsks(s).length > 0;
  if (asks) how.set(c.stage, { ...how.get(c.stage), k: "needs" });
  const now = c.status === "succeeded" ? "" : [...how].find(([, { k }]) => k === "now" || k === "needs" || k === "bad" || k === "off")?.[0];
  const mine = s.mine !== false;
  const href = (key: string) => {
    if (!open.pick && open.at === key) return null;
    const post = stepPost(c, key);
    if (post) return threadPageHref(post);
    return open.pick ? null : threadPageHref(s.id, key && tabOf(c, key));
  };
  const of = ({ key, stage, gate, name, agent }: Stop): Face => {
    const { k, n } = how.get(key);
    const kind = gate == null && c.stages.find((v) => v.stage === stage)?.kind;
    const code = kind === "code" || kind === "decide";
    const who = kind === "decide" ? "Decide" : code ? "Code" : gate == null ? doer(agent) : approver(s);
    const note: Partial<Record<typeof k, ReactNode>> = {
      now: <small><Since since={c.visits.at(-1).started} /></small>,
      needs: <small className="pw-sun">{mine ? "Needs you" : "Waiting"}</small>,
      bad: <small className="pw-red">{gate == null ? "Failed" : "Rejected"}</small>,
      off: <small>Stopped</small>,
    };
    return {
      name, title: [name, who, n > 1 ? `${n} times` : ""].filter(Boolean).join(", "),
      face: code ? <span className="av flow-code"><Icon name={kind === "decide" ? "branch" : "code"} /></span> : gate == null ? <Avatar agent={agent} /> : <ApproverAvatar s={s} />,
      note: size === "thread" ? note[k] || (who !== name && <small>{who}</small>) : null,
    };
  };
  return (
    <Row
      plan={size === "thread" ? whole : brief(whole, how)}
      size={size} how={how} ways={ways(c)} of={of} tip={tip}
      first={size === "card" ? undefined : { name: "All", face: <Avatar agent={s.agent} /> }}
      on={open.at || now || (size === "card" ? undefined : "")} href={href} {...open}
    />
  );
}

export function RunState({ s }: { s: Run }) {
  const asks = useAsks(s).length > 0;
  const status = asks ? "waiting" : s.pipeline.status;
  return (
    <span className={`pw-state is-${status}`}>
      {status === "running" && <i className="pulse" />}
      {status === "waiting" && s.mine === false ? `Waiting for ${approver(s)}` : labels[status]}
    </span>
  );
}
// How long its steps have been at work, counting up while one is.
export function RunTime({ c }: { c: PipelineCourse }) {
  const now = useNow(c.status === "running" ? 1000 : 3600e3);
  return <time>{dur(total(c, now))}</time>;
}
export const going = (c: PipelineCourse) => c.status === "running" || c.status === "waiting";
// Whether a run of yours that you stopped can go on. One that stopped at its limit can't.
export const goesOn = (s: Run) => s.mine !== false && s.pipeline.status === "stopped" && (roomy(s.pipeline) || !s.pipeline.visits.at(-1).finished);

// The row over a run's conversation. `stick`: with the strip that takes its place once it's scrolled away.
export function RunBand({ s, stick = false, ...open }: Open & { s: Run; stick?: boolean }) {
  const band = useRef<HTMLElement>(null);
  const [past, setPast] = useState(false);
  const c = s.pipeline;
  useEffect(() => {
    if (!stick) return;
    // Under the page's bar, which is over the top of it.
    const seen = new IntersectionObserver(([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < 0), { rootMargin: "-60px 0px 0px" });
    seen.observe(band.current);
    return () => seen.disconnect();
  }, [stick]);
  const edit = pipelineHref(s);
  const stop = s.mine !== false && going(c);
  // A step's own page has no run conversation to explain a failure or retry.
  const why = !open.pick && c.status === "failed" ? whyFailed(c) : null;
  const over = edit && !stop && !goesOn(s) && !(c.status === "failed" && roomy(c));
  return (
    <>
      <section className="pw-band" aria-label={c.name} ref={band} data-tabs-of={s.id}>
        <header className="pw-top">
          <RunState s={s} />
          <RunTime c={c} />
          {why && <span className="pw-why" title={why}>{why}</span>}
          <span className="pw-acts">
            {stop && <StopButton s={s} />}
            {(goesOn(s) || (why && s.mine !== false && roomy(c))) && <GoOn s={s} />}
            {over && <RunAgain s={s} />}
            {edit && (
              <a className="btn btn--line btn--sm" href={edit}>
                <Icon name="pencil" />
                Edit
              </a>
            )}
          </span>
        </header>
        <RunRow s={s} size="thread" tip {...open} />
      </section>
      {stick && past && (
        <div className="pw-stick">
          <div className="pw-stuck">
            <RunRow s={s} size="stuck" {...open} />
            <span className="pw-where">
              {c.status === "running" ? (
                <>
                  <b>{c.stages.find((x) => x.stage === c.stage)?.name}</b>
                  <Since since={c.visits.at(-1).started} />
                </>
              ) : (
                <RunState s={s} />
              )}
            </span>
            {stop && <StopButton s={s} className="btn btn--line btn--sm pw-stop" />}
          </div>
        </div>
      )}
    </>
  );
}
