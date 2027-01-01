// What else there is to do with a pipeline, on its page: deleting it.
import { useState } from "react";
import type { PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import { plural } from "../../lib/format.ts";
import { go, pipelinesHref } from "../../lib/route.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { kept, savedAway, useHere, useSend } from "./data.ts";
import { keep } from "./Editor.tsx";

export function More({ pipeline: p }: Pick<PipelineWhole, "pipeline">) {
  const action = p.generation ? p.archived ? "Restore" : "Archive" : "Delete";
  const rows = [{ value: "remove", text: action, face: <Icon name={p.generation ? "archive" : "trash"} /> }];
  const [deleting, setDeleting] = useState(false);
  const { send, busy, error } = useSend();
  const here = useHere();
  const remove = async () => {
    if (!(await send(kept(p.id, p.generation ? "/archive" : "/delete"), { generation: p.generation, archived: !p.archived }))) return;
    keep(p.id, null);
    if (here.current) go(p.generation ? "#/flows" : pipelinesHref());
    else savedAway();
  };
  const what = [plural(p.versions, "version"), p.on.length > 0 && plural(p.on.length, "schedule")].filter(Boolean).join(" and ");
  return (
    <>
      <MenuPick id={`pipeline-more:${p.id}`} label="More" title="More" face={<Icon name="dots" />} btnClass="icon-btn" menuClass="pw-more" none rows={rows} onPick={() => setDeleting(true)} />
      {deleting && (
        <Dialog label={`${action} ${p.name}`} className="pipe-dialog" open onClose={() => !busy && setDeleting(false)}>
          <div className="pipe-form">
            <div className="pipe-tools">
              <h2>{p.name}</h2>
              <button type="button" className="icon-btn" aria-label="Close" title="Close" disabled={busy} onClick={() => setDeleting(false)}>
                <Icon name="x" />
              </button>
            </div>
            {!p.generation && <span>Deletes {what}. No undo.</span>}
            {!!p.generation && !p.archived && !!p.on.length && <span>Turn off the schedule on {p.on[0].machine} before archiving.</span>}
            {error && <div role="alert" className="pipe-error">{error}</div>}
            <button type="button" className="btn btn--dark" disabled={busy || !!p.generation && !p.archived && !!p.on.length} onClick={() => void remove()}>{action}</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
