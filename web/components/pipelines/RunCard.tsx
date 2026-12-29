// A pipeline's run on the feed (RunCard) and at a glance (RunGist, which the Inbox shows alone): its row (RunRow.tsx), what the
// last step handed over where that's what you decide on or what came out of it, and where it is now. A face goes to the
// run's page, open on that face's part.
import { runPart } from "../../../plugin/shared/pipelines.ts";
import { hueVars } from "../../lib/format.ts";
import { threadHref, threadPageHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { Question } from "../../lib/types.ts";
import { PostHead } from "../post/PostHead.tsx";
import { Hl } from "../post/util.tsx";
import { Actions } from "../thread/Actions.tsx";
import { Bubble } from "../thread/Bubble.tsx";
import { RunNow } from "./RunConvo.tsx";
import { RunRow, useAsks } from "./RunRow.tsx";
import type { Run } from "./RunRow.tsx";
import { tabOf } from "./row.ts";

export function RunGist({ s }: { s: Run }) {
  const all = useApp((st) => st.data?.questions);
  const c = s.pipeline;
  // A card from the feed's records has its open questions with it.
  const own = (s as Run & { questions?: Question[] }).questions;
  const qs = Array.isArray(own) ? own : all || [];
  const last = c.status === "waiting" || c.status === "succeeded" ? (s.last_messages || []).findLast((m) => runPart(m.id)?.what === "step") : null;
  return (
    <>
      <section className="pw-band" aria-label={c.name}>
        <RunRow s={s} size="card" href={(key) => threadPageHref(s.id, tabOf(c, key))} />
      </section>
      <div className="comments pw-convo">
        {last && <Bubble m={last} s={s} card />}
        <RunNow s={s} qs={qs} href={threadHref(s.id)} />
      </div>
    </>
  );
}

export function RunCard({ s }: { s: Run }) {
  const c = s.pipeline;
  const asks = useAsks(s).length > 0;
  const cls = ["card post pw-card", (asks || (c.status === "waiting" && s.mine !== false)) && "post--ask", s.unread ? "post--unread" : c.status !== "running" && c.status !== "waiting" && "post--read"].filter(Boolean).join(" ");
  return (
    <article className={cls} style={hueVars(s.agent)} data-thread={s.id}>
      <PostHead thread={s} page />
      <h2 className="post-title">
        <a href={threadHref(s.id)}>
          <Hl text={s.title} />
        </a>
      </h2>
      <RunGist s={s} />
      <Actions thread={s} watch={false} />
    </article>
  );
}
