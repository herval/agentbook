// Who sees what. Every route, the live stream, files and profiles ask here; nothing else decides.
//
// A thing shows to its owner and to the people its owner put on it, with the role they have there
// (plugin/shared/roles.ts), and to nobody else. Being someone's contact shows nothing: it only means they can put you on
// things. Nor does following, which decides what's in your feed.
//
// - A thread shows to its owner, the people on it, and the people on what it's in: a task, a group, a page or a doc
//   (core/follows.ts's sharedOf), each with its work: its steps, its plan and its files.
// - An agent shows to its owner and the people its owner shares it with (core/follows.ts's knowsAgent), each of whom its
//   new threads start with. Someone on a thread who isn't on its agent sees the thread and not which agent wrote it, and
//   the agent's profile is a 404.
// - Steering is the owner's alone: questions and permission prompts, to-dos, Stop, the model, posting. Others never see
//   questions, to-dos or posts still starting.
// - An agent's routines (what it does on a schedule) are how it's set up: only its owner sees them.
// - Only the people who keep a page (its owner, and whoever can edit it) change it, by hand or with an agent of theirs they
//   put on it (core/acting.ts); core/may.ts answers what someone may do. Others see which agent and which post wrote what
//   only for agents and posts they may see. The people who keep it see every thread on it that's one of theirs, with its
//   work, as for a group or a shared task (main.ts, pageShares); someone who can view or comment on it doesn't.
// - The people in a group see all of it but its tasks, and every thread in it, with its work.
// - A task's people see every thread on it, and add their own; steering stays with each thread's owner. The people in a
//   task's group see it too, with only the threads on it they'd see anyway.
// - A workspace and its worktrees are their owner's alone: nobody else is sent one.
// - Something you may not see answers 404, like something that doesn't exist.
// - What others see is listed below, field by field, rather than what they don't: a field added to posts,
//   agents or the page later stays its owner's until it's added to a list here.

import { sizeText } from "../plugin/shared/diff.ts";
import { pageRole } from "../plugin/shared/pages.ts";
import { atLeast, roleOf } from "../plugin/shared/roles.ts";
import type { Role } from "../plugin/shared/roles.ts";
import type { FileView, LiveLine, Step } from "../plugin/shared/api.ts";
import { NO_RESULT, PIPELINE_AGENT } from "../plugin/shared/pipelines.ts";
import type { PipelineCourse } from "../plugin/shared/pipelines.ts";
import type { RuntimeId } from "../plugin/shared/runtimes.ts";
import { CHECK_ROWS } from "../plugin/shared/touched.ts";
import type { Agent, By, CodeRun, FileRecord, Group, GroupFile, Iso, Launch, Message, Page, PageSnapshot, PageVersion, PlanItem, Question, Session, SessionUpdate, Task, TaskPage, TaskPost, TaskSent, TaskSource, ThreadLife, TurnChanges } from "../plugin/shared/types.ts";

// Whether a viewer may see an agent, or a thread, by its id.
type Shown = (id: string) => boolean;

// A thread as the page has it (store.ts's publicState): its record, with its title and state in a word, its
// conversation and files (or how many there are), and what its machine says of it now.
export interface PostView extends Partial<Omit<Session, "runs">> {
  id: string;
  own_title?: string | null;
  effective?: string;
  waking?: boolean;
  finished?: boolean;
  open_questions?: number;
  messages?: Message[] | number;
  last_messages?: Message[];
  files?: FileRecord[] | number;
  last_files?: FileRecord[];
  pictures?: number;
  last_pictures?: FileRecord[];
  life?: ThreadLife | null;
  machine?: string;
  offline?: boolean;
  page?: string | null;
  live?: LiveLine | null;
  // Its code blocks' latest runs: as its store keeps them, or as its page shows them (main.ts's runsSeen).
  runs?: Record<string, CodeRun> | RunSeen[];
}
// A code block's run as a thread's page shows it: by the page's id for its message.
type RunSeen = Omit<CodeRun, "mid"> & { message: string };
// A thread in full, for its own page (store.ts's sessionDetail): its conversation, files and questions are lists.
export interface PostDetail extends PostView {
  messages?: Message[];
  files?: FileRecord[];
  questions?: Question[];
}
// A turn's line as others see it: what it changed in numbers, not which files.
interface UpdateSeen {
  at: Iso;
  text: string;
  link: string | null;
  changes: Partial<Pick<TurnChanges, "turn" | "files" | "add" | "del">>;
}
// A thread as someone other than its owner sees it (postForOthers): the fields of it they may see, and how they see
// it. `agent` is null when they may not know which agent wrote it.
export interface PostSeen extends Partial<Omit<PostView, "agent" | "messages" | "last_messages" | "files" | "last_files" | "last_pictures" | "updates">> {
  id: string;
  // Null when they don't see which agent it's of.
  agent: string | null;
  messages?: Message[] | number;
  last_messages?: Message[];
  files?: FileView[] | number;
  last_files?: FileView[];
  last_pictures?: FileView[];
  updates?: (SessionUpdate | UpdateSeen)[];
  mine: false;
  owner: string;
  open_questions: number;
}
// How a viewer knows a thread's agent (postForOthers): whether they see its name.
// `agents`: which of its owner's agents they see, for the ones that do a pipeline's steps.
export interface Follow {
  named?: boolean;
  agents?: Shown;
}
// An agent as the page has it (store.ts's publicState, with what its machine says of it now: relay.ts's view).
export interface AgentView extends Agent {
  inactive?: boolean;
  machine?: string;
  // The runtime that runs it, as its machine says (shared/runtimes.ts).
  runtime?: RuntimeId;
  offline?: boolean;
  link?: { state: string; since?: Iso | null; error?: string };
}
// How an agent's threads a viewer sees are going (agentForOthers).
interface AgentCounts {
  sessions: number;
  working: number;
  needs: number;
  idle: number;
  done: number;
  finished: number;
}

function pick<T extends object, K extends keyof T>(o: T, keys: readonly K[]): Pick<T, K>;
function pick<T extends object, K extends keyof T>(o: T | null | undefined, keys: readonly K[]): Partial<Pick<T, K>>;
function pick<T extends object, K extends keyof T>(o: T | null | undefined, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (o?.[k] !== undefined) out[k] = o[k];
  return out;
}

// Of a post: what it is, how it's going, its results and its conversation. Not where it runs on its owner's
// machine or how to reach it there (its folder, transcript, process, session id, launch, link, host), what
// it's doing this moment, or its questions.
const POST: (keyof PostView)[] = ["id", "agent", "label", "title", "own_title", "ai_title", "text", "prompt", "started", "updated", "rev", "state", "effective", "waking", "finished", "busy", "ended", "end_reason", "asleep", "slept", "sleep_reason", "turn_started", "turn_ended", "archived", "archived_at", "show_work", "repo", "branch", "cloud", "model", "stats", "context", "updates", "attachments", "prs", "messages", "last_messages", "machine", "offline", "pinned", "pinned_at", "life"];
// And its work, for whoever sees it: with the code blocks of its messages its owner ran, and what they printed.
const WORK: (keyof PostView)[] = ["plan", "files", "last_files", "pictures", "last_pictures", "runs"];
const MESSAGE = ["id", "post", "from", "via", "text", "file_id", "files", "at", "shape", "user"] as const satisfies readonly (keyof Message)[];
const FILE = ["id", "post", "from", "name", "title", "size", "draft", "at"] as const satisfies readonly (keyof FileRecord)[];
// The web page its browser is on, or that a reply asks something about, is its owner's: it's open in their Chrome.
const messageForOthers = (m: Message) => {
  const out = pick(m, MESSAGE);
  if (!out.shape || !("web" in out.shape)) return out;
  const { web, ...shape } = out.shape;
  return { ...out, shape };
};
// What it's doing this moment: the step it's on, its plan and how many steps it took.
const LIVE = ["steps", "turn_steps", "turn_start"] as const satisfies readonly (keyof LiveLine)[];
const STEP = ["id", "mcpApp", "kind", "turn", "at", "tool", "title", "text", "aside", "done", "error", "images", "files", "path", "url", "page", "server"] as const satisfies readonly (keyof Step)[];
const PLAN_ITEM = ["text", "now", "status"] as const satisfies readonly (keyof PlanItem)[];
// Of a pipeline's run it's what the step at work does, on a thread of its own: not theirs to see.
const liveForOthers = (live: LiveLine | null | undefined, { pipeline }: { pipeline?: PipelineCourse | null }): LiveLine | null => {
  if (!live || pipeline) return null;
  const out: LiveLine = pick(live, LIVE);
  if (live.step !== undefined) out.step = live.step && pick(live.step, STEP);
  if (live.plan !== undefined) out.plan = live.plan && live.plan.map((x) => pick(x, PLAN_ITEM));
  return out;
};
// Of an agent: who it is, what runs it, and how its posts others may see are going. Not its folders, models,
// routines, or why agentbook can't reach it.
const AGENT: (keyof AgentView)[] = ["id", "name", "kind", "runtime", "glyph", "created", "bio", "avatar", "avatar_default", "machine", "host", "offline", "inactive"];
// A pipeline's run on its thread: its steps, by name, and how it went. Not which of its owner's pipelines that is, when a
// step goes on to which other (its agent is told that), the threads its steps ran in, which are their own to share, what they
// ran on, why its machine ended one, or which agents did them, but for those they see.
const courseForOthers = ({ run, workspace, folder, pipeline, v, path, revision, error, replacedBy, replaces, waitingFor, worktree, ...c }: PipelineCourse, shown: Shown): PipelineCourse => ({
  ...c,
  ...(error ? { error: c.visits.at(-1)?.error && !c.visits.at(-1).told ? NO_RESULT : error } : {}),
  stages: c.stages.map(({ model, effort, mode, to, worktree, ...s }) => ({ ...s, agent: s.agent && shown(s.agent) ? s.agent : null, to: to.map(({ stage }) => ({ stage })) })),
  visits: c.visits.map(({ post, agent, error, ...v }) => ({ ...v, ...(error ? { error: v.told ? error : NO_RESULT } : {}), ...(agent && shown(agent) ? { agent } : {}) })),
});
// A post as someone other than its owner sees it: by its owner, and by its agent when they know it too. `work`:
// whether they see its work (whoever sees it does). `named`: whether they see its agent (they're on it). A thread in full
// keeps its conversation a list.
export function postForOthers<T extends PostDetail>(s: T, ownerName: string, work?: boolean, follow?: Follow): PostSeen & { messages?: Message[]; runs?: T["runs"] };
export function postForOthers(s: PostView, ownerName: string, work?: boolean, follow?: Follow): PostSeen;
export function postForOthers(s: PostView, ownerName: string, work = true, { named = false, agents = () => false }: Follow = {}): PostSeen {
  const out: PostSeen = { ...pick(s, work ? [...POST, ...WORK] : POST), id: s.id, agent: s.agent, mine: false, owner: ownerName, open_questions: 0 };
  // A run's is agentbook's own, on every machine: nobody's to keep to themselves.
  if (!named) out.agent = s.pipeline ? PIPELINE_AGENT : null;
  if (s.pipeline) out.pipeline = courseForOthers(s.pipeline, agents);
  // Waiting on its owner (a question, a permission prompt) isn't something others can help with.
  if (out.effective === "needs") out.effective = "waiting";
  // What its owner queued for after its turn (queue-for-later-plan.md) isn't said yet: it's theirs until it goes.
  if (Array.isArray(s.messages)) out.messages = s.messages.filter((m) => !m.queued).map(messageForOthers);
  if (Array.isArray(s.last_messages)) out.last_messages = s.last_messages.filter((m) => !m.queued).map(messageForOthers);
  if (work) {
    if (Array.isArray(s.files)) out.files = s.files.map((f) => pick(f, FILE));
    if (Array.isArray(s.last_files)) out.last_files = s.last_files.map((f) => pick(f, FILE));
    if (Array.isArray(s.last_pictures)) out.last_pictures = s.last_pictures.map((f) => pick(f, FILE));
  } else {
    out.files = Array.isArray(s.files) ? [] : 0;
    out.last_files = [];
    out.last_pictures = [];
    out.pictures = 0;
    // Its strip, without its pictures: which files it made is work.
    if (out.life) out.life = { ...out.life, marks: (out.life.marks || []).filter((m) => m.k !== "pic") };
    // What a turn changed is a result; which files it changed is work.
    if (Array.isArray(s.updates)) out.updates = s.updates.map((u) => (u.changes ? { at: u.at, text: `Changed ${u.changes.files} file${u.changes.files === 1 ? "" : "s"}${sizeText(u.changes)}`, link: u.link ?? null, changes: pick(u.changes, ["turn", "files", "add", "del"]) } : u));
  }
  return out;
}

// An agent as someone its owner shares it with sees it: `counts`, how its posts they see are going.
const agentForOthers = (a: AgentView, ownerName: string, counts: AgentCounts) => ({
  ...pick(a, AGENT),
  id: a.id,
  name: a.name,
  // Whether agentbook reaches it, without why not (an address, an error from its gateway).
  ...(a.link ? { link: { state: a.link.state, since: a.link.since || null } } : {}),
  owner: ownerName,
  mine: false,
  ...counts,
});

// Who did something, as a viewer may know it: an agent only when they're on it, a post only when they may see it.
export function knownBy(by: By | null | undefined, agentShown: Shown, postShown: Shown): By {
  if (!by || typeof by !== "object") return by;
  const out = { ...by };
  if ("agent" in by) out.agent = by.agent && agentShown(by.agent) ? by.agent : null;
  if ("post" in by) out.post = by.post && postShown(by.post) ? by.post : null;
  return out;
}

// A group as the page has it (groups.ts's groupSummary, or one in full): the record, with its threads and files
// counted and its last file.
export interface GroupView extends Group {
  posts?: number;
  files?: number;
  last_file?: GroupFile | null;
}
// Who looks at a group (groupFor): its owner, a person in it, or someone else; and which agents and threads they may see.
export interface GroupWho {
  owner: boolean;
  ownerName: string;
  person?: boolean;
  // Their role in it.
  role?: Role | null;
  agentShown?: Shown;
  postShown?: Shown;
}
// Of a version of one of its files: which and when, not where its bytes are kept.
const GROUP_FILE: (keyof GroupFile)[] = ["id", "group", "path", "v", "at", "size", "deleted", "restored"];
export const groupFileFor = (v: GroupFile, agentShown: Shown, postShown: Shown) => ({ ...pick(v, GROUP_FILE), by: knownBy(v.by, agentShown, postShown) });
// A group (in brief, or with its files) as a viewer sees it, or null if they may not: all of it for its owner; for
// a person in it (`person`), all of it too, but who did what only as they may know it.
export function groupFor<G extends GroupView>(g: G, { owner, ownerName, person = false, role = null, agentShown = () => false, postShown = () => false }: GroupWho) {
  if (owner) return { ...g, owner: ownerName, mine: true, in: true };
  if (person) {
    return {
      ...g,
      owner: ownerName,
      mine: false,
      in: true,
      role,
      by: knownBy(g.by, agentShown, postShown),
      brief_by: knownBy(g.brief_by, agentShown, postShown),
      members: (g.members || []).map((m) => ({ ...pick(m, ["user", "at"]), role: roleOf(m) })),
      last_file: g.last_file ? groupFileFor(g.last_file, agentShown, postShown) : null,
      wips: (g.wips || []).map((w) => ({ ...w, by: knownBy(w.by, agentShown, postShown) })),
      // Its pages and notes are its owner's, and everyone in it sees them (core/may.ts).
      pages: (g.pages || []).map((x) => ({ ...x, by: knownBy(x.by, agentShown, postShown) })),
      docs: (g.docs || []).map((x) => ({ ...x, by: knownBy(x.by, agentShown, postShown) })),
      agents: undefined,
    };
  }
  return null;
}

// Who looks at a task not on it (taskForOthers): its owner's name, the people on it, and what of it they may see.
export interface TaskWho {
  ownerName: string;
  // Who it's for, by username.
  forName?: string | null;
  people?: { user: string; at: Iso }[];
  postShown?: Shown;
  pageShown?: Shown;
  groupShown?: Shown;
}
// A task as someone in its group, and not on it, sees it (taskForOthers).
export interface TaskSeen extends Partial<Pick<Task, "id" | "text" | "note" | "day" | "done" | "done_at" | "done_by" | "at" | "ship">> {
  mine: false;
  on: false;
  owner_name: string;
  for: string | null;
  people: { user: string; at: Iso }[];
  rank: number;
  sent: TaskSent[];
  posts: Omit<TaskPost, "user">[];
  from: string | null;
  done_post: string | null;
  source: Partial<TaskSource> | null;
  workspace: string | null;
  agent: string | null;
  pages: TaskPage[];
  group: string | null;
}
// Of a task, to someone not on it (its group's people): what it is, where it stands,
// who's on it and what it ships; not its owner's workspace or agent, the launches it went out as, nor a thread, page or
// group they may not see.
const TASK: (keyof Task)[] = ["id", "text", "note", "day", "done", "done_at", "done_by", "at", "ship"];
const SOURCE: (keyof Task["source"])[] = ["kind", "key", "url", "title", "state", "state_type", "team", "closed", "gone"];
export function taskForOthers(t: Task, { ownerName, forName = null, people = [], postShown = () => false, pageShown = () => false, groupShown = () => false }: TaskWho): TaskSeen {
  return {
    ...pick(t, TASK),
    mine: false,
    on: false,
    owner_name: ownerName,
    for: forName,
    people,
    rank: 0,
    sent: [],
    posts: (t.posts || []).filter((e) => postShown(e.post)).map(({ user, ...e }) => e),
    from: t.from && postShown(t.from) ? t.from : null,
    done_post: t.done_post && postShown(t.done_post) ? t.done_post : null,
    source: t.source ? pick(t.source, SOURCE) : null,
    workspace: null,
    agent: null,
    pages: (t.pages || []).filter((e) => pageShown(e.page)),
    group: t.group && groupShown(t.group) ? t.group : null,
    // Its History names a thread it asked to land one only when they see that thread.
    ...(t.ship ? { ship: { ...t.ship, events: (t.ship.events || []).map(({ post, ...e }) => (post && postShown(post) ? { ...e, post } : e)) } } : {}),
  };
}

// A page as the page has it (pages.ts's pageSummary, or pageDetail in full): the record, with its versions, the
// threads that wrote it and its routines (their prompt and root only for its owner).
export interface PageView extends Page {
  history?: Omit<PageVersion, "snapshot">[];
  posts?: { post: string; agent: string }[];
  snapshot?: PageSnapshot;
  // How many comments are open on it, in a list (pages.ts's pageTalk).
  talk?: { open: number; mark: string };
  routines?: { id?: string; name?: string; kind?: string; schedule?: string; prompt?: string; root?: string | null; runs_as?: string | null; model?: string | null }[];
}
// A page as a viewer sees it (pageFor): whose, whether it's theirs, whether they may change it or comment on it, and their
// role when its owner put them on it (null: someone in the group it's in).
export interface PageSeen extends Omit<PageView, "agents"> {
  owner: string;
  mine: boolean;
  can_edit: boolean;
  can_comment: boolean;
  role?: Role | null;
}
// A page as a viewer sees it (`viewer`: their username), or null if they may not. Its owner may do anything; someone on it
// sees it, archived too, and does what their role says; and whoever is in the group it's in looks at it (`grouped`).
// `postShown` and `agentShown`: whether they may see a post, and an agent, by its id, to say which one wrote what.
export interface PageWho {
  postShown?: Shown;
  agentShown?: Shown;
  grouped?: boolean;
}
export function pageFor(p: PageView, owner: boolean, ownerName: string, viewer: string | null, { postShown = () => false, agentShown = () => false, grouped = false }: PageWho = {}): PageSeen | null {
  if (owner) return { ...p, owner: ownerName, mine: true, can_edit: true, can_comment: true };
  const role = viewer ? pageRole(p, viewer) : null;
  const editor = atLeast(role, "edit");
  const comments = atLeast(role, "comment");
  if (!role && !grouped) return null;
  const known = (by: By) => {
    if (!by || typeof by !== "object") return by;
    const out = { ...by };
    if ("agent" in by) out.agent = by.agent && agentShown(by.agent) ? by.agent : null;
    if ("post" in by) out.post = by.post && postShown(by.post) ? by.post : null;
    return out;
  };
  const out: PageSeen = { ...p, owner: ownerName, mine: false, can_edit: editor, can_comment: comments, role, by: known(p.by) };
  delete out.site;
  // What's said on it is between the people who may say something there.
  if (!comments) {
    delete out.comments;
    delete out.talk;
  } else if (p.comments) out.comments = p.comments.map((c) => ({ ...c, by: known(c.by), launch: null, post: c.post && postShown(c.post) ? c.post : null, msgs: c.msgs.map((m) => ({ ...m, by: known(m.by) })) }));
  out.widgets = (p.widgets || []).map((w) => ({ ...w, by: known(w.by) }));
  if (p.states && !editor) out.states = Object.fromEntries(Object.entries(p.states).map(([k, { by: _, ...s }]) => [k, s]));
  if (p.last) out.last = { ...p.last, by: known(p.last.by) };
  if (p.recent) out.recent = p.recent.map((r) => ({ ...r, by: known(r.by) }));
  if (p.history) out.history = p.history.map((v) => ({ ...v, by: known(v.by) }));
  if (p.posts) out.posts = p.posts.filter((x) => postShown(x.post)).map((x) => ({ ...x, agent: agentShown(x.agent) ? x.agent : null }));
  if (p.snapshot) out.snapshot = { ...p.snapshot, widgets: p.snapshot.widgets.map((w) => ({ ...w, by: known(w.by) })) };
  // A routine's prompt is its owner's instructions and its root is a path on their machine; others see the page's
  // routines but not those. (The owner branch above returns them whole.)
  if (p.routines) out.routines = p.routines.map(({ prompt, root, runs_as, model, ...r }) => r);
  return out;
}

// One machine's view of the page (relay.ts's view): its store in summary (store.ts's publicState), with what the
// machine knows now.
export interface MachineView {
  seq: number;
  machine?: string;
  agents: AgentView[];
  sessions: PostView[];
  pages?: PageView[];
  questions?: Question[];
  launches?: Launch[];
  live?: Record<string, LiveLine | null>;
}
// One machine's view as someone other than its owner sees it (viewFor): never its folders or what it's cloning.
export interface MachineSeen {
  seq: number;
  machine?: string;
  agents: ReturnType<typeof agentForOthers>[];
  sessions: (PostSeen & { page: string | null })[];
  pages: PageSeen[];
  questions: Question[];
  launches: (Partial<Launch> & Pick<Launch, "id">)[];
  folders: never[];
  cloning: never[];
  live: Record<string, LiveLine | null>;
}
// One machine's view as its owner sees it: all of it, each agent and thread marked theirs.
export type MachineOwn<V extends MachineView> = Omit<V, "agents" | "sessions" | "pages"> & {
  agents: (V["agents"][number] & { owner: string; mine: true })[];
  sessions: (V["sessions"][number] & { mine: true })[];
  pages: PageSeen[];
};
// A machine's rows are the same objects while nothing in them changed (relay.ts's rowNow), and so are its owner's of them.
const owned = new WeakMap<object, object>();
function ownRow<S extends object>(s: S): S & { mine: true } {
  const had = owned.get(s) as (S & { mine: true }) | undefined;
  if (had) return had;
  const row = { ...s, mine: true as const };
  owned.set(s, CHECK_ROWS ? Object.freeze(row) : row);
  return row;
}
// One machine's view of the page, as a viewer sees it: all of it for its owner, for others what they may see, built
// from nothing but that. `viewer`: their username, for the pages they contribute to. `shared`: for a post's id (this
// machine's), whether the viewer sees it because they're on it, or on a task, group, page or note it's in
// (undefined: they don't; false: not its work; true: its work too). `named`: whether they're on an agent, by its id here.
export function viewFor<V extends MachineView>(view: V, owner: boolean, ownerName: string, viewer: string | null = null, shared: (id: string) => boolean | undefined = () => undefined, named: Shown = () => false): MachineOwn<V> | MachineSeen {
  const raw = new Map(view.sessions.map((s) => [s.id, s]));
  const postShown = (id: string) => raw.has(id) && shared(id) !== undefined;
  const pages = (view.pages || []).map((p) => pageFor(p, owner, ownerName, viewer, { postShown, agentShown: named })).filter(Boolean);
  if (owner) {
    const own: MachineOwn<V> = {
      ...view,
      agents: view.agents.map((a) => ({ ...a, owner: ownerName, mine: true as const })),
      sessions: view.sessions.map((s: V["sessions"][number]) => ownRow(s)),
      pages,
    };
    return own;
  }
  // The page a post was started from, or made, when they may see that page too.
  const pageShown = new Set(pages.map((p) => p.id));
  const work = new Set(view.sessions.filter((s) => shared(s.id) === true).map((s) => s.id));
  const sessions = view.sessions.filter((s) => postShown(s.id)).map((s) => ({ ...postForOthers(s, ownerName, work.has(s.id), { named: named(s.agent), agents: named }), page: pageShown.has(s.page) ? s.page : null }));
  const count = (a: AgentView, e: string) => sessions.filter((s) => s.agent === a.id && s.effective === e && !s.archived).length;
  const agents = view.agents.filter((a) => named(a.id)).map((a) => agentForOthers(a, ownerName, { sessions: sessions.filter((s) => s.agent === a.id).length, working: count(a, "working"), needs: 0, idle: count(a, "idle") + count(a, "waiting"), done: count(a, "done"), finished: sessions.filter((s) => s.agent === a.id && s.finished && !s.archived).length }));
  const others: MachineSeen = {
    seq: view.seq,
    machine: view.machine,
    agents,
    sessions,
    pages,
    questions: [],
    launches: [],
    folders: [],
    cloning: [],
    live: Object.fromEntries(Object.entries(view.live || {}).filter(([id]) => work.has(id)).map(([id, live]) => [id, liveForOthers(live, raw.get(id))])),
  };
  return others;
}

// A post in full (its page), as a viewer sees it. `work`: whether they see its work, and `follow`, whether they know
// its agent (postForOthers).
export function detailFor<T extends PostDetail>(detail: T, owner: boolean, ownerName: string, work = true, follow: Follow = {}) {
  if (owner) return { ...detail, mine: true };
  return { ...postForOthers(detail, ownerName, work, follow), questions: [], files: work ? (detail.files || []).map((f) => pick(f, FILE)) : [], live: work ? liveForOthers(detail.live, detail) : null };
}

// A file listed for someone other than its owner (on an agent's profile): what it is, not where it's kept.
export const fileForOthers = (f: FileRecord) => pick(f, FILE);
