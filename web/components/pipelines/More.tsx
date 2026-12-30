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

const ROWS = [{ value: "delete", text: "Delete", face: <Icon name="trash" /> }];
export function More({ pipeline: p }: Pick<PipelineWhole, "pipeline">) {
  const [deleting, setDeleting] = useState(false);
  const { send, busy, error } = useSend();
  const here = useHere();
  const remove = async () => {
    if (!(await send(kept(p.id, "/delete"), {}))) return;
    keep(p.id, null);
    if (here.current) go(pipelinesHref());
    else savedAway();
  };
  const what = [plural(p.versions, "version"), p.on.length > 0 && plural(p.on.length, "schedule")].filter(Boolean).join(" and ");
  return (
    <>
      <MenuPick id={`pipeline-more:${p.id}`} label="More" title="More" face={<Icon name="dots" />} btnClass="icon-btn" menuClass="pw-more" none rows={ROWS} onPick={() => setDeleting(true)} />
      {deleting && (
        <Dialog label={`Delete ${p.name}`} className="pipe-dialog" open onClose={() => !busy && setDeleting(false)}>
          <div className="pipe-form">
            <div className="pipe-tools">
              <h2>{p.name}</h2>
              <button type="button" className="icon-btn" aria-label="Close" title="Close" disabled={busy} onClick={() => setDeleting(false)}>
                <Icon name="x" />
              </button>
            </div>
            <span>Deletes {what}. No undo.</span>
            {error && <div role="alert" className="pipe-error">{error}</div>}
            <button type="button" className="btn btn--dark" disabled={busy} onClick={() => void remove()}>Delete</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
