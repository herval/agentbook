// A workspace's page: its Threads and Worktrees. Only its owner's: there's no one else's to open.
// (components/workspaces/Workspace.tsx draws each part.)
import { useEffect, useState } from "react";
import { workspaces } from "../../lib/agents.ts";
import { go, pipelinesHref, replaceHash, useRoute, workspaceHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Composer } from "../../components/Composer.tsx";
import { Loading } from "../../components/Loading.tsx";
import { HereNone } from "../../components/ScopeBar.tsx";
import { ShellMsg } from "../../components/Shell.tsx";
import { TasksCard } from "../../components/TasksCard.tsx";
import { WsAbout, WsAgents, WsHead, WsPages, WsSettings, WsWip } from "../../components/workspaces/Workspace.tsx";
import type { WsFull } from "../../components/workspaces/Workspace.tsx";
import { setCompose } from "../../components/bar/compose.ts";
import { FeedStream } from "../../components/FeedStream.tsx";

const WS_STYLE = { "--hue": "var(--ink)", "--tint": "var(--well)" } as React.CSSProperties;

export function WorkspacePage() {
  const route = useRoute();
  const { id } = route;
  const tab = route.tab === "worktrees" ? "worktrees" : "threads";
  const data = useApp((s) => s.data);
  const w = data?.workspaces ? (workspaces().find((x) => x.id === id) as WsFull | undefined) : undefined;
  // Follow old run notices only for the owner. Skip the workspace composer and
  // replace the old address so Back returns to the thread that linked here.
  useEffect(() => {
    if (route.old) history.replaceState(history.state, "", workspaceHref(id, tab));
    if (route.tab === "pipelines" && w) replaceHash(pipelinesHref({ workspace: id, machine: route.machine, ...route.pipeline }));
  }, [route, id, tab, w]);
  if (!w && data?.workspaces)
    return (
      <ShellMsg>
        <p>This workspace isn't on your list.</p>
      </ShellMsg>
    );
  if (!w || route.tab === "pipelines") return <ShellMsg><Loading /></ShellMsg>;
  return <Mine w={w} tab={tab} />;
}

function Mine({ w, tab }: { w: WsFull; tab: string }) {
  const [settings, setSettings] = useState(false);
  // A workspace's page starts its threads in it: its composer's workspace is this one, and stays picked after.
  useEffect(() => setCompose({ wsPick: w.id }), [w.id]);
  const empty = (
    <section className="card empty-card">
      <p>
        No threads in {w.name} yet. Start one above, and it works in {w.name}'s folder.
      </p>
    </section>
  );
  return (
    <>
      <section className="profile-top" style={WS_STYLE}>
        <div className="profile-in">
          <WsHead w={w} tab={tab} onSettings={() => setSettings(true)} />
        </div>
      </section>
      <div className="prof-body" style={WS_STYLE}>
        <div className="prof-col">
          <div>
            <WsAbout w={w} />
          </div>
          <div>
            <WsAgents w={w} />
          </div>
          <div>
            <TasksCard own={w.id} />
          </div>
          <div>
            <WsPages w={w} />
          </div>
        </div>
        <div className="prof-col">
          {tab === "worktrees" ? (
            <WsWip w={w} />
          ) : (
            <>
              <div>
                <Composer />
              </div>
              {/* The feed includes starting threads and respects the agent and status filters. */}
              <FeedStream name="workspace" id={w.id} empty={(F) => <HereNone name="workspace" feed={F} count={0} none={empty} />} />
            </>
          )}
        </div>
      </div>
      <WsSettings w={w} open={settings} onClose={() => setSettings(false)} onRemoved={() => (setSettings(false), go("#/"))} />
    </>
  );
}
