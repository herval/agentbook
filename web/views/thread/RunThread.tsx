// A pipeline's run on its page (ThreadPage.tsx): its row over its conversation, "All" to start with, or the part of the face
// you pick there (RunConvo.tsx). Beside it, how long each step took and the files they handed over.
import { useEffect } from "react";
import { hueVars } from "../../lib/format.ts";
import { copyShareLink } from "../../lib/links.ts";
import { markRead, markUnread, useReadInView } from "../../lib/read.ts";
import { keepTab } from "../../lib/route.ts";
import type { ThreadDetail } from "../../lib/types.ts";
import { Icon } from "../../components/Icon.tsx";
import { Keyed } from "../../components/Keyed.tsx";
import { MenuPick } from "../../components/MenuPick.tsx";
import { RunBody, RunFoot, RunTimes } from "../../components/pipelines/RunConvo.tsx";
import { pipelineHref } from "../../components/pipelines/RunRow.tsx";
import type { Run } from "../../components/pipelines/RunRow.tsx";
import { keyAt, tabOf } from "../../components/pipelines/row.ts";
import { PostHead } from "../../components/post/PostHead.tsx";
import { Hl } from "../../components/post/util.tsx";
import { archivable, archiveThread, hideThread, pinThread, pinnable } from "../../components/thread/Actions.tsx";
import { FileChip } from "../../components/thread/FileChip.tsx";
import { Sec } from "../../components/thread/Sec.tsx";
import { MachineOff } from "../../components/thread/Sections.tsx";
import { RunTabs, useSubTabs } from "../../components/thread/SubTabs.tsx";
import { useSubs } from "../../components/thread/Subs.tsx";

function More({ s }: { s: Run }) {
  const rows = [
    ...(s.archived || s.hidden ? [] : [{ value: "read", text: s.unread ? "Mark read" : "Mark unread", face: <Icon name={s.unread ? "check" : "eye"} /> }]),
    { value: "link", text: "Copy link", face: <Icon name="link" /> },
    ...(pinnable(s) ? [{ value: "pin", text: s.pinned ? "Unpin" : "Pin", face: <Icon name="pin" /> }] : []),
    ...(s.mine !== false && !s.archived ? [{ value: "hide", text: s.hidden ? "Unhide" : "Hide", face: <Icon name="eyeOff" /> }] : []),
    ...(archivable(s) ? [{ value: "archive", text: s.archived ? "Unarchive" : "Archive", face: <Icon name="archive" /> }] : []),
  ];
  const does: Record<string, () => unknown> = {
    read: () => (s.unread ? markRead(s.id) : markUnread(s.id)),
    link: () => copyShareLink("thread", s.id),
    pin: () => pinThread(s.id, !s.pinned),
    hide: () => hideThread(s.id, !s.hidden),
    archive: () => archiveThread(s.id, !s.archived, true),
  };
  return <MenuPick id={`run-more:${s.id}`} label="More" title="More" face={<Icon name="dots" />} btnClass="icon-btn" menuClass="pw-more" rows={rows} onPick={(what) => void does[what]()} />;
}

export function RunThread({ detail, unread }: { detail: ThreadDetail; unread: boolean }) {
  const s = detail as unknown as Run;
  const files = detail.files || [];
  const tabs = useSubTabs(s, useSubs(s));
  const at = keyAt(s.pipeline, tabs.picked?.id);
  const tab = at && tabOf(s.pipeline, at);
  useEffect(() => keepTab(tab), [tab]);
  useReadInView(s.id, unread);
  const home = pipelineHref(s);
  return (
    <div className="sess-shell thread-page pw-run">
      <main>
        <p className="crumbs crumbs--thread">
          {home && (
            <>
              <a href="#/flows">Flows</a>
              <span className="sep">/</span>
            </>
          )}
          <a href={home || undefined}>{s.pipeline.name}</a>
        </p>
        <article className="card post post--full" style={hueVars(s.agent)}>
          <Keyed k="head">
            <PostHead thread={s} tools={<More s={s} />} />
          </Keyed>
          {s.title && s.title !== s.pipeline.name && <Keyed k="title">
            <h1 className="post-title post-title--big">
              <Hl text={s.title} />
            </h1>
          </Keyed>}
          <RunTabs s={s} on={tabs} stick />
          <Keyed k="offline">
            <MachineOff s={detail} />
          </Keyed>
          <Keyed k="convo">
            <div className="comments pw-convo" id="convo">
              <RunBody detail={detail} on={tabs} />
            </div>
          </Keyed>
          <Keyed k="reply">
            <div className="comments">
              <RunFoot detail={detail} on={tabs} />
            </div>
          </Keyed>
        </article>
      </main>
      <aside className="rail sess-side">
        <Keyed k="time" className="card rail-card side-sec">
          <Sec k="time" label="Time">
            <RunTimes s={s} />
          </Sec>
        </Keyed>
        <Keyed k="files" className="card rail-card side-sec">
          {files.length > 0 && (
            <Sec k="files" label="Files" count={<span className="muted">{files.length}</span>}>
              <div className="files-row">
                {files.map((f) => (
                  <FileChip key={f.id} f={f} />
                ))}
              </div>
            </Sec>
          )}
        </Keyed>
      </aside>
    </div>
  );
}
