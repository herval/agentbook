import type { ComponentType } from "react";
import { Feed } from "./feed/Feed.tsx";
import { PostPage } from "./feed/PostPage.tsx";
import { ThreadPage } from "./thread/ThreadPage.tsx";
import { SubPage } from "./thread/SubPage.tsx";
import { Tasks } from "./tasks/Tasks.tsx";
import { TaskPage } from "./tasks/TaskPage.tsx";
import { Connectors } from "./tasks/Connectors.tsx";
import { Worktrees } from "./worktrees/Worktrees.tsx";
import { WorktreePage } from "./worktrees/WorktreePage.tsx";
import { Artifacts } from "./artifacts/Artifacts.tsx";
import { PageView } from "./pages/PageView.tsx";
import { RoutinesMoved } from "./routines/RoutinesMoved.tsx";
import { Flows } from "./flows/Flows.tsx";
import { MyRoutine } from "./routines/MyRoutine.tsx";
import { NotePage } from "./notes/NotePage.tsx";
import { Groups } from "./groups/Groups.tsx";
import { GroupPage } from "./groups/GroupPage.tsx";
import { Agents } from "./agents/Agents.tsx";
import { AgentPage } from "./agents/AgentPage.tsx";
import { SkillPage } from "./agents/SkillPage.tsx";
import { AgentRoutine } from "./agents/AgentRoutine.tsx";
import { PersonPage } from "./people/PersonPage.tsx";
import { PipelinePage } from "./people/PipelinePage.tsx";
import { People } from "./people/People.tsx";
import { ThreadMap } from "./people/ThreadMap.tsx";
import { MachinePage } from "./machines/MachinePage.tsx";
import { Connect } from "./machines/Connect.tsx";
import { ImagePage } from "./machines/ImagePage.tsx";
import { WorkspacePage } from "./workspaces/WorkspacePage.tsx";
import { AddWorkspace } from "./workspaces/AddWorkspace.tsx";
import { OpenLink } from "./OpenLink.tsx";

export const VIEWS: Record<string, ComponentType> = {
  feed: Feed,
  fpost: PostPage,
  open: OpenLink,
  session: ThreadPage,
  sub: SubPage,
  tasks: Tasks,
  task: TaskPage,
  connectors: Connectors,
  worktrees: Worktrees,
  worktree: WorktreePage,
  artifacts: Artifacts,
  page: PageView,
  routines: RoutinesMoved,
  flows: Flows,
  myroutine: MyRoutine,
  note: NotePage,
  groups: Groups,
  group: GroupPage,
  agents: Agents,
  agent: AgentPage,
  skill: SkillPage,
  routine: AgentRoutine,
  person: PersonPage,
  pipeline: PipelinePage,
  people: People,
  threadmap: ThreadMap,
  machine: MachinePage,
  connect: Connect,
  image: ImagePage,
  workspace: WorkspacePage,
  addws: AddWorkspace,
};
