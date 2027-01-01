// A pipeline's versions, newest first: what each changed, and which is in use. Any of them can be again. On top, a newer
// one its repository has.
import { useState } from "react";
import { draftOf } from "../../../plugin/shared/pipeline-draft.ts";
import type { Pipeline, PipelineToImport, PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import type { PipelineVersion } from "../../../plugin/shared/saved-pipelines.ts";
import { agoText } from "../../lib/format.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { Changes } from "./Changes.tsx";
import { kept, savedAway, useHere, useRead, useSend } from "./data.ts";
import { ImportButton, unfit } from "./Import.tsx";
import { follow } from "./Schedules.tsx";
import { done } from "./steps.ts";

type Props = {
  all: PipelineWhole;
  newer?: PipelineToImport;
  // Another version is in use: the pipeline as it is now.
  changed: (all: PipelineWhole) => void;
};

function What({ now, was, from }: { now: Pipeline; was?: Pipeline; from?: PipelineVersion["from"] }) {
  if (!was) return <span>{from ? "Imported" : "Created"}</span>;
  const all = done(draftOf(now), draftOf(was));
  if (all.length) return <Changes all={all} />;
  // What the steps' agents are told besides, which the editor has no box for. Or only what's written about the pipeline.
  return <span>{JSON.stringify(now.team) === JSON.stringify(was.team) ? "Same steps" : "Changed the agents' instructions"}</span>;
}

function VersionsDialog({ all, newer, changed, onClose }: Props & { onClose: () => void }) {
  const { pipeline: p, workspace } = all;
  const { data, error: unread, refresh } = useRead<{ live: string; versions: PipelineVersion[] }>(kept(p.id, "/versions"));
  const { send, busy, error } = useSend();
  const here = useHere();
  const now = (next: PipelineWhole) => {
    refresh();
    changed(next);
  };
  const use = async (version: string) => {
    const next = await send<PipelineWhole>(kept(p.id, "/use"), { version, generation: p.generation });
    if (!next) return;
    await follow(next);
    if (here.current) now(next);
    else savedAway();
  };
  const why = newer && unfit(newer);
  return (
    <Dialog label={`Versions of ${p.name}`} className="pipe-dialog pipe-dialog--wide" open onClose={onClose}>
      <div className="pipe-form">
        <div className="pipe-tools">
          <h2>Versions</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        {(unread || error) && <div role="alert" className="pipe-error">{unread || error}</div>}
        {!data && !unread && <Loading />}
        {data && (
          <div className="pv-list">
            {newer && (
              <div className="pv-row">
                <Icon name="download" />
                <div className="pv-what">
                  <b>Newer version</b>
                  {why && <span className="pipe-error">{why}</span>}
                  <small>{[newer.at && agoText(newer.at), newer.commit?.slice(0, 8), newer.subject].filter(Boolean).join(" · ")}</small>
                </div>
                {!why && <ImportButton workspace={workspace.id} from={newer} done={now} />}
              </div>
            )}
            {data.versions.map((x, i) => (
              <div key={x.id} className="pv-row" aria-current={x.id === data.live || undefined}>
                <b className="pv-v">v{x.v}</b>
                <div className="pv-what">
                  <What now={x.definition} was={data.versions[i + 1]?.definition} from={x.from} />
                  <small>{[agoText(x.at), x.from?.commit.slice(0, 8), x.from?.subject].filter(Boolean).join(" · ")}</small>
                </div>
                {x.id === data.live ? <span className="chip">In use</span> : (
                  <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void use(x.id)}>Use</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function VersionsButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn--line btn--sm" title="Versions" onClick={() => setOpen(true)}>
        <Icon name="history" />v{props.all.pipeline.v}
      </button>
      {open && <VersionsDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}
