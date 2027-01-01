// What the workspaces' repositories have to import: each pipeline once, from the machine with the newest, and whether
// that's here already, or newer than what's here.
import type { PipelineList, PipelinesFound, PipelineToImport, PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import { agoText, plural } from "../../lib/format.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { endpoint, inRepo, pipelineAt, savedAway, useHere, useReads, useSend } from "./data.ts";
import { follow } from "./Schedules.tsx";

// One of them as it is there now: a pipeline of its own here, or the next version of the one it was imported as.
export function ImportButton({ workspace, from: { machine, folder, path, id, generation }, done }: { workspace: string; from: Pick<PipelineToImport, "machine" | "folder" | "path" | "id" | "generation">; done: (all: PipelineWhole) => void }) {
  const { send, busy, error } = useSend();
  const here = useHere();
  const take = async () => {
    const all = await send<PipelineWhole>(`${endpoint(workspace)}/import`, { machine, folder, path, generation });
    if (!all) return;
    await follow(all);
    if (here.current) done(all);
    else savedAway();
  };
  return (
    <>
      <button type="button" className="btn btn--dark btn--sm" disabled={busy} onClick={() => void take()}>
        {id ? "Update" : "Import"}
      </button>
      {error && <span role="alert" className="pipe-error">{error}</span>}
    </>
  );
}

// What keeps one from running here, if anything does.
export const unfit = (p: PipelineToImport) => p.problems[0] || (p.needs.length ? `Needs ${p.needs.join(", ")}.` : "");

const FORMAT = "https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md";
export function ImportDialog({ workspaces, onClose, done }: { workspaces: PipelineList["workspaces"]; onClose: () => void; done: () => void }) {
  const here = workspaces.filter((w) => w.same === w.id && w.checkouts.some((c) => c.online));
  const { answers, loading, refresh } = useReads<PipelinesFound>(here.map((w) => inRepo(w.id, true)));
  const all = here.map((w, i) => ({ w, ...answers[i] }));
  const some = all.filter(({ data }) => data?.found.length);
  const unread = all.flatMap(({ w, data, error }) => [...(error ? [`${w.name} · ${error}`] : []), ...(data?.unread || []).map((x) => `${w.name} · ${x.machine} · ${x.error}`)]);
  return (
    <Dialog label="Import flows" className="pipe-dialog pipe-dialog--wide" open onClose={onClose}>
      <div className="pipe-form">
        <div className="pipe-tools">
          <h2>Import</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        {some.map(({ w, data }) => (
          <section key={w.id} className="pv-list">
            {here.length > 1 && <h4>{w.name}</h4>}
            {data.found.map((p) => {
              const why = unfit(p);
              return (
                <div key={p.path} className="pv-row">
                  <div className="pv-what">
                    <strong>{p.name}</strong>
                    <code>{p.path.replace("/factory.yaml", "")}</code>
                    {why ? <span className="pipe-error">{why}</span> : <small>{[plural(p.stages, "step"), p.at && agoText(p.at)].filter(Boolean).join(" · ")}</small>}
                  </div>
                  {!why && (!p.id || p.newer) ? <ImportButton workspace={w.id} from={p} done={() => { done(); refresh(); }} />
                    : p.id && <a className="btn btn--line btn--sm" href={pipelineAt(p.id)}>Open</a>}
                </div>
              );
            })}
          </section>
        ))}
        {loading && <Loading />}
        {!loading && !some.length && (
          <div className="pipe-blank">
            <h3>{here.length ? "No flows in your repositories." : "No machine online."}</h3>
            {here.length > 0 && <>
              <code>.agents/pipelines/&lt;name&gt;/factory.yaml</code>
              <a className="btn" href={FORMAT} target="_blank" rel="noopener noreferrer">Open Factory Spec <Icon name="external" /></a>
            </>}
          </div>
        )}
        {unread.length > 0 && (
          <details className="pipe-unread">
            <summary>{plural(unread.length, "checkout")} unavailable</summary>
            {unread.map((x) => <div key={x}>{x}</div>)}
          </details>
        )}
      </div>
    </Dialog>
  );
}
