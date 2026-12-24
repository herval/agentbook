// What a reply has besides its words, in the chat (ChatConvo.tsx): more messages under it, as someone would send them,
// where its thread's page has one card (ReplyShape.tsx, whose parts these are). A picture, a chart or a draft is a bubble
// of its own. Last is what its agent decided, each with the other ways beside it, and what's next, as lines to tick.
//
// What you pick goes together, as one message: with Send over the box (ChatPicks), or under what you write in the box.
// On an older reply there's nothing to pick: what it decided and what's yours stay as words, and the rest of what was
// next goes.
import type { ReactNode } from "react";
import type { Message, Thread } from "../../lib/types.ts";
import type { OpenItem, ShapeAct, TurnCall } from "../../../plugin/shared/types.ts";
import { Icon } from "../../components/Icon.tsx";
import { WChart } from "../../components/pages/widgets.tsx";
import { CardsBlock, CompareBlock, DraftCard, HandoverCard, sendLabel, sendPicks, SlotsBlock } from "../../components/thread/reply-made.tsx";
import type { ReplyCx } from "../../components/thread/reply-made.tsx";
import { callWays, hasNextCard, openWays, repeats } from "../../components/thread/reply-choices.ts";
import type { ReplyChoicePlan } from "../../components/thread/reply-choices.ts";
import { CasesBlock, ClipBlock, FlowBlock, Md, MoveBlock, PartsBlock, WordingBlock } from "../../components/thread/reply-shapes.tsx";
import { pickWay, toggleReplyPick, useReplyPicks } from "../../components/thread/reply-state.ts";
import { ChecksBlock, ExcerptsBlock, PathBlock, QuickRow, useShape, YoursBlock } from "../../components/thread/ReplyShape.tsx";
import { Diagram } from "../../components/visual/Diagram.tsx";

// `act`: it's the latest, and its agent takes a message now. `last`: it's the latest, whatever it takes.
export function ChatParts({ m, s, act, last }: { m: Message; s: Thread; act: boolean; last: boolean }) {
  const { sh, cx, yours } = useShape({ m, s, act, replies: m.shape?.replies });
  const part = (key: string, node: ReactNode, cls = "") => (
    <div className="cm-say is-more" data-chat-part={key} key={key}>
      <div className={`cm-bub cm-part ${cls}`}>{node}</div>
    </div>
  );
  const titled = (title: ReactNode, node: ReactNode) => (
    <>
      {title ? <p className="cm-part-h">{title}</p> : null}
      {node}
    </>
  );
  return (
    <>
      {sh.compare ? part("compare", <CompareBlock cx={cx} c={sh.compare} />, sh.compare.kind === "before_after" ? "cm-pic" : sh.compare.kind === "numbers" ? "" : "cm-wide") : null}
      {sh.flow ? part("flow", <FlowBlock cx={cx} f={sh.flow} />) : null}
      {sh.cases ? part("cases", <CasesBlock cx={cx} c={sh.cases} />) : null}
      {sh.parts ? part("parts", <PartsBlock cx={cx} p={sh.parts} />, "cm-wide") : null}
      {sh.wording ? part("wording", <WordingBlock cx={cx} w={sh.wording} />) : null}
      {sh.clip ? part("clip", <ClipBlock cx={cx} c={sh.clip} />, "cm-wide") : null}
      {sh.diagram ? part("diagram", titled(sh.diagram.title, <Diagram dg={sh.diagram} />), "cm-wide") : null}
      {sh.chart ? part("chart", titled(sh.chart.title, <WChart d={sh.chart} title={sh.chart.title} />), "cm-wide") : null}
      {sh.path ? part("path", <PathBlock path={sh.path} />, "cm-wide") : null}
      {sh.excerpts ? part("excerpts", <ExcerptsBlock ex={sh.excerpts} />, "cm-wide") : null}
      {sh.checks?.some((c) => c.status !== "passed") ? part("checks", <ChecksBlock cx={cx} checks={sh.checks} />) : null}
      {(sh.drafts || []).map((d, i) => part(`draft${i}`, d.kind === "handover" ? <HandoverCard cx={cx} d={d} i={i} /> : <DraftCard cx={cx} d={d} i={i} />, "cm-wide"))}
      {sh.cards?.length ? part("cards", <CardsBlock cx={cx} cards={sh.cards} pick={sh.cardsPick} />, "cm-wide") : null}
      {sh.slots ? part("slots", <SlotsBlock cx={cx} sl={sh.slots} />, "cm-wide") : null}
      {sh.move ? part("move", <MoveBlock cx={cx} mv={sh.move} />, act ? "cm-asks" : "") : null}
      {yours.length ? part("todos", <YoursBlock cx={cx} yours={yours} />) : null}
      {hasNextCard(sh) ? <Next cx={cx} calls={sh.verdict.calls || []} open={sh.verdict.open || []} last={last} /> : null}
    </>
  );
}

// A way to go, picked or not.
const Way = ({ on, pick, children }: { on: boolean; pick: () => void; children: ReactNode }) => (
  <button className="cm-way" type="button" aria-pressed={on} onClick={pick}>
    {on ? <Icon name="check" /> : null}
    {children}
  </button>
);
// What a line is about, before what was chosen or the ways it can go.
const About = ({ cx, text, more = true }: { cx: ReplyCx; text: string; more?: boolean }) => (
  <b>
    <Md cx={cx} text={text} />
    {more && !/[:?!]$/.test(text.trim()) ? ":" : ""}
  </b>
);

function Next({ cx, calls, open, last }: { cx: ReplyCx; calls: TurnCall[]; open: OpenItem[]; last: boolean }) {
  const { m, act } = cx;
  const on = useReplyPicks(m.id);
  const items = open.map((o, i) => ({ o, i, ways: act && !cx.gone(`open:${i}`) ? openWays(o) : [] }));
  const yours = items.filter((x) => x.o.whose === "you");
  const said = items.filter((x) => last && x.o.whose !== "you" && x.ways.length !== 1);
  const ticks = items.filter((x) => x.ways.length === 1);
  const ways = (kind: "calls" | "open", i: number, list: ShapeAct[]) =>
    list.map((a, k) => (
      <Way key={k} on={on[kind]?.[i] === k} pick={() => pickWay(m.id, kind, i, on[kind]?.[i] === k ? null : k)}>
        {a.label}
      </Way>
    ));
  const words = calls.length + yours.length + said.length > 0;
  if (!words && !ticks.length) return null;
  return (
    <div className="cm-say is-more" data-chat-part="next">
      {words ? (
        <div className={`cm-bub cm-next${ticks.length ? " has-keys" : ""}`}>
          {calls.length ? <p className="cm-part-h">Decided</p> : null}
          {calls.map((c, i) => {
            const other = act && !cx.gone(`call:${i}`) ? callWays(c) : [];
            return (
              <div className={`cm-line-w${other.length && on.calls?.[i] != null ? " is-off" : ""}`} role="group" aria-label={c.what} key={`c${i}`}>
                <span>
                  <About cx={cx} text={c.what} />{" "}
                  <span className="cm-chose">
                    <Md cx={cx} text={c.chose} />
                  </span>
                </span>
                {ways("calls", i, other)}
              </div>
            );
          })}
          {said.length ? <p className="cm-part-h">Next</p> : null}
          {said.map(({ o, i, ways: list }) => (
            <div className="cm-line-w" role="group" aria-label={o.text} key={`o${i}`}>
              <span>{list.length ? <About cx={cx} text={o.text} /> : <Md cx={cx} text={o.text} />}</span>
              {ways("open", i, list)}
            </div>
          ))}
          {yours.map(({ o, i }) => (
            <div className="cm-yours" key={`y${i}`}>
              <Icon name="hand" />
              <span>
                <b>Yours:</b> <Md cx={cx} text={o.text} />
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {ticks.length ? (
        <div className="cm-keys" role="group" aria-label="Next">
          {ticks.map(({ o, i, ways: [a] }) => (
            <label key={i}>
              <span>
                {repeats(a.label, o.text) ? null : <b>{a.label} </b>}
                <Md cx={cx} text={o.text} />
              </span>
              <input type="checkbox" checked={on.open?.[i] === 0} onChange={() => pickWay(m.id, "open", i, on.open?.[i] === 0 ? null : 0)} />
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Over the box: the replies its latest suggests, and once something's picked, the one button that sends all of that. They
// send at once when there's nothing to pick them with; else they're picked too.
export function ChatPicks({ cx, plan, replies }: { cx: ReplyCx; plan: ReplyChoicePlan; replies: string[] }) {
  const on = useReplyPicks(cx.m.id).replies;
  const n = plan.picked.length;
  const together = plan.batch && hasNextCard(cx.m.shape);
  if (!together && !n) return replies.length ? <QuickRow s={cx.s} m={cx.m} picks={replies} /> : null;
  if (!n && !replies.length) return null;
  return (
    <div className="quick-row" data-chat-picks={n}>
      {together
        ? replies.map((r, i) =>
            cx.gone(`reply:${i}`) ? null : (
              <button className="quick" type="button" aria-pressed={!!on?.[i]} key={i} onClick={() => toggleReplyPick(cx.m.id, i)}>
                {on?.[i] ? <Icon name="check" /> : null}
                {r}
              </button>
            ),
          )
        : null}
      {plan.parallel ? (
        <button className="quick" type="button" data-chat-parallel="" onClick={() => void sendPicks(cx, plan, plan.parallel)}>
          In parallel
        </button>
      ) : null}
      {n ? (
        <button className="quick quick--send" type="button" data-chat-send="" onClick={() => void sendPicks(cx, plan)}>
          {sendLabel(plan)}
        </button>
      ) : null}
    </div>
  );
}
