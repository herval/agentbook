// Compact right-rail Needs you card shown on Feed in non-Inbox modes (Cards, Compact, Pictures),
// hidden whenever nothing needs attention.
import { ago } from "../../lib/format.ts";
import { openInbox } from "../../lib/read.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp, useThreadRow } from "../../lib/store.ts";
import type { Question } from "../../lib/types.ts";
import { Avatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { ASKING_WORDS, useBellLists } from "../../components/bar/bell.ts";
import type { AskingThread, Failing } from "../../components/bar/bell.ts";

function QuestionRow({ q }: { q: Question }) {
  const s = useThreadRow(q.post);
  const href = threadHref(q.post, `ask=${encodeURIComponent(q.id)}`);
  return (
    <a className="rail-need-row" href={href}>
      <Avatar agent={s?.agent || "claude"} size="av--xs" />
      <span className="rail-need-txt">
        <b>{s?.title || s?.label || "Waiting thread"}</b>
        <small>{q.kind === "permission" ? "Permission requested" : q.title || "Needs your answer"}</small>
      </span>
      <time>{ago(q.asked)}</time>
    </a>
  );
}

function AskingRow({ s }: { s: AskingThread }) {
  return (
    <a className="rail-need-row" href={threadHref(s.id)}>
      <Avatar agent={s.agent} size="av--xs" />
      <span className="rail-need-txt">
        <b>{s.title || s.label}</b>
        <small>{s.asking?.line || ASKING_WORDS[s.asking?.kind || "needs_you"] || "Needs you"}</small>
      </span>
      <time>{ago(s.asking?.at || s.updated)}</time>
    </a>
  );
}

function FailingRow({ f }: { f: Failing }) {
  return (
    <a className="rail-need-row" href={f.href}>
      <span className="rail-need-ico">
        <Icon name="repeat" />
      </span>
      <span className="rail-need-txt">
        <b>{f.name}</b>
        <small>{f.times > 1 ? `Failed ${f.times}×` : "Routine failed"}{f.error ? ` · ${f.error}` : ""}</small>
      </span>
      {f.at ? <time>{ago(f.at)}</time> : null}
    </a>
  );
}

export function NeedsRailCard() {
  const { questions, asking, failed, needs } = useBellLists();
  const rows = useApp((s) => s.rows);
  if (!needs) return null;
  const qPostIds = new Set(questions.map((q) => q.post));
  const askOnly = asking.filter((s) => !qPostIds.has(s.id) && !rows[s.id]?.archived);
  return (
    <section className="card rail-card rail-card--needs" aria-label="Needs you">
      <div className="rail-h-row">
        <h3 className="rail-h">
          Needs you <span className="inbox-pill inbox-pill--sun">{needs}</span>
        </h3>
        <button className="rail-h-act" type="button" onClick={openInbox}>
          Open Inbox
        </button>
      </div>
      <div className="rail-need-list">
        {questions.slice(0, 5).map((q) => (
          <QuestionRow key={q.id} q={q} />
        ))}
        {askOnly.slice(0, 4).map((s) => (
          <AskingRow key={s.id} s={s} />
        ))}
        {failed.slice(0, 3).map((f) => (
          <FailingRow key={f.key} f={f} />
        ))}
      </div>
    </section>
  );
}
