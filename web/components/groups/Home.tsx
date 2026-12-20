// A group's Group tab, as a page has its Page: its feed in the middle, newest first, under the box that starts a thread
// in it; who's in it, its files and what it's for on the left; its tasks, its WIP and the notes to its threads on the
// right. Ported from the old page's groupTimeline, groupAddThread, groupLeft, groupRight, groupTasks and groupWipCard.
import { useEffect, useRef, useState } from "react";
import { pickFile, post } from "../../lib/api.ts";
import { ago, agoText, hueVars, plural } from "../../lib/format.ts";
import { setDraft, useDraft } from "../../lib/hooks.ts";
import { artifactsHref } from "../../lib/artifacts.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { groupHref, NO_SCOPE, noteHref, pageHref, personHref, scopeHref, taskHref } from "../../lib/route.ts";
import { agentOf, allRows, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, GroupView, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, ThingFace, YouAvatar } from "../Avatar.tsx";
import { Composer } from "../Composer.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { NewPoll } from "../post/Poll.tsx";
import { HereNone } from "../ScopeBar.tsx";
import type { FeedView } from "../bar/scope.ts";
import { SendBox, SendButton } from "../SendBox.tsx";
import { TaskRowItem } from "../tasks/TaskRow.tsx";
import { addTask, openTasks, tasksLens, ticked } from "../tasks/tasks.ts";
import { threadCapsOf } from "../../../plugin/shared/runtimes.ts";
import { namesIn } from "../../../plugin/shared/mentions.ts";
import { samePresetName } from "../../../plugin/shared/presets.ts";
import { getPresets, presetUsed } from "../bar/presets.tsx";
import { presetGuestBody } from "../thread/guest-rows.ts";
import { wipHref, wipMeta, wipOrder, wipPutIn, wipWhy } from "../worktrees/wips.ts";
import type { Wip } from "../worktrees/wips.ts";
import { FindBox } from "./Find.tsx";
import { fileBase, fileDir, groupBy, groupById, groupIn, groupMine, groupPeople, groupPrOpen, groupThingNew, groupThingPut, groupThings, groupThreads, groupWips, isImage, loadGroup, thingsToAdd, useGroupUi, wipsToAdd } from "./groups.ts";
import { canEdit, isOwner } from "../../lib/may.ts";
import { MentionRoles, forgetRoles, namedIn, rolesPicked } from "../people/MentionRoles.tsx";
import type { GroupPr } from "./groups.ts";
import { ByFace, WipDot } from "./parts.tsx";
import { ThreadsElsewhere } from "../people/AskedElsewhere.tsx";
import { FeedStream } from "../FeedStream.tsx";
import { listWords, threadLabelled, threadName } from "../../lib/agents.ts";

// Adding files to it (`dir`: the folder they go in), each as it's read: its threads hear about each.
export function groupUpload(g: GroupRow, dir = "") {
  pickFile(async (files: File[]) => {
    for (const file of files) {
      const content_base64 = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] || "");
        r.readAsDataURL(file);
      });
      const p = dir ? `${dir}/${file.name}` : file.name;
      const res = await post(`/api/groups/${encodeURIComponent(g.id)}/files`, { path: p, content_base64 });
      if (res.ok) toast(`Added ${p} to ${g.name}'s files. The group's threads hear about it with their next message.`);
    }
    loadGroup();
  }, true);
}

// Its feed, as the server lists it (q/feed, narrowed to the group), as the feed has it: the threads still starting
// on top, then the rest newest first, and the box to start one in it. Someone else sees the ones in it that they may
// see.
// `view`: the app's mode as this page shows it. The Workbench and the Chat have boxes of their own.
export function GroupTimeline({ g, view }: { g: GroupRow; view: FeedView }) {
  const canAdd = canEdit(g) && !g.archived;
  useApp((s) => s.rows);
  const [polling, setPolling] = useState(false);
  const voters = groupThreads(g).some((s) => !s.archived && !s.talk);
  const empty = (
    <section className="card empty-card">
      <p>{g.archived || !groupIn(g) ? "No threads." : `No threads yet. Start one above${canAdd && addable(g).length ? ", or add one of yours" : ""}.`}</p>
      <GroupAddThread g={g} />
    </section>
  );
  return (
    <>
      {view === "workbench" || view === "chat" ? null : (
        <div data-key="composer">
          {canAdd && polling ? (
            <section className="card pn-card">
              <NewPoll group={g.id} onClose={() => setPolling(false)} />
            </section>
          ) : canAdd ? (
            <Composer group={g.id} onPoll={voters ? () => setPolling(true) : undefined} />
          ) : null}
        </div>
      )}
      {/* Its threads, as its bar narrows them (by agent, workspace and status), as every feed shows. */}
      <FeedStream name="group" id={g.id} compose={canAdd ? { group: g.id } : null} acts={<GroupAddThread g={g} />} empty={(F) => <HereNone name="group" feed={F} count={0} none={empty} />} />
    </>
  );
}

// Your threads that could go in it: any of yours that isn't in it, newest first.
const addable = (g: GroupRow) =>
  allRows()
    .filter((s) => s.mine !== false && s.group !== g.id && !s.archived)
    .sort((a, b) => String(b.updated || b.started || "").localeCompare(String(a.updated || a.started || "")))
    .slice(0, 80);
// Putting a thread of yours in it, from beside its threads: any of yours that isn't in it, newest first, found by
// its title, each with the group it's in now (a thread is in one group at most, so this takes it out of that one).
// Anyone in it adds their own.
function GroupAddThread({ g }: { g: GroupRow }) {
  useApp((s) => s.rows);
  if (!canEdit(g) || g.archived) return null;
  const rows = addable(g);
  if (!rows.length) return null;
  const note = (s: Thread) => (s.group && groupById(s.group) ? `in ${groupById(s.group).name}` : ago(s.updated || s.started));
  // In it: the thread hears the brief and who else is here with its next message.
  const pick = async (id: string) => {
    const s = threadRow(id);
    const was = s?.group && groupById(s.group);
    if ((await post(`/api/groups/${encodeURIComponent(g.id)}/threads`, { post: id })).ok) toast(`${threadLabelled(s) || "It"} is in ${g.name}${was ? `, out of ${was.name}` : ""}. It hears the brief and who else is here with its next message.`);
    loadGroup();
  };
  return (
    <MenuPick
      id={`group-add:${g.id}`}
      label="Thread"
      title="Put one of your threads in the group"
      face={
        <>
          <Icon name="plus" />
          <span className="opt-v">Add a thread</span>
        </>
      }
      none
      rows={rows.map((s) => ({ value: s.id, text: s.title || threadName(s), face: <Avatar agent={s.agent} size="av--xs" />, note: note(s) }))}
      onPick={pick}
    />
  );
}

// The left of a group: who's in it and what each is doing, its newest files, and what it's for (its brief).
export function groupLeft(g: GroupRow, d: GroupView | null) {
  return [
    { key: "who", node: <WhoCard g={g} /> },
    { key: "files", node: <FilesCard g={g} d={d} /> },
    { key: "about", node: <AboutCard g={g} /> },
  ];
}
function AboutCard({ g }: { g: GroupRow }) {
  const isIn = groupIn(g);
  return (
    <section className="card rail-card gr-about">
      <h3 className="rail-h">
        About{canEdit(g) ? <a href={groupHref(g, "brief")}>Edit</a> : null}
      </h3>
      {g.brief?.trim() ? <Markdown text={g.brief} className="md brief" /> : <p className="muted rail-empty">{isIn ? "No brief yet. Every thread in the group is told it: the goal, the ground rules, where things go." : "No brief."}</p>}
      {isIn ? (
        <p className="rail-note">
          Every thread in it is told this when it starts, and hears when it changes.
          {groupMine(g) ? (
            <>
              {" "}
              <a href={groupHref(g, "brief")}>What it's told</a>
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
function WhoCard({ g }: { g: GroupRow }) {
  const me = useApp((s) => s.me?.username);
  useApp((s) => s.rows);
  const mine = groupMine(g);
  const ts = groupThreads(g);
  // What someone's threads in it are doing: asking you, working, or how many there are.
  const doing = (theirs: typeof ts, none: string) => {
    const ask = theirs.find((s) => s.effective === "needs");
    const live = theirs.find((s) => s.effective === "working");
    if (ask) return <small className="sun">{threadName(ask)} needs you</small>;
    if (live) return <small>{`${threadName(live)}: ${live.doing || "working"}`}</small>;
    return <small>{theirs.length ? `${plural(theirs.length, "thread")} here` : none}</small>;
  };
  const owner = g.owner || "?";
  const threadsOf = (u: string) => ts.filter((s) => (u === me ? s.mine !== false : s.owner === u));
  // The people in it, each with what their threads here are doing (the ones you see).
  const person = (u: string) => {
    const theirs = threadsOf(u);
    return (
      <div className="mem" key={`u:${u}`}>
        {u === me ? <YouAvatar size="av--sm" /> : <PersonAvatar who={u} size="av--sm" />}
        <span>
          {u === me ? (
            <b>You</b>
          ) : (
            <a href={personHref(u)}>
              <b>@{u}</b>
            </a>
          )}
          {doing(theirs, "In it")}
        </span>
      </div>
    );
  };
  return (
    <section className="card rail-card">
      <h3 className="rail-h">
        Members<a href={groupHref(g, "members")}>{isOwner(g) ? "Change" : "All"}</a>
      </h3>
      {mine ? (
        <div className="mem">
          <YouAvatar size="av--sm" />
          <span>
            <b>You</b>
            {doing(threadsOf(me), "Owner")}
          </span>
        </div>
      ) : (
        <div className="mem">
          <PersonAvatar who={owner} size="av--sm" letter={owner[0].toUpperCase()} />
          <span>
            <a href={personHref(g.owner)}>
              <b>@{g.owner}</b>
            </a>
            {doing(threadsOf(owner), "Owner")}
          </span>
        </div>
      )}
      {groupPeople(g).map(person)}
    </section>
  );
}
function FilesCard({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const isIn = groupIn(g);
  const files = (d?.file_list || []).slice(0, 6);
  return (
    <section className="card rail-card">
      <h3 className="rail-h">
        Files<a href={groupHref(g, "files")}>{g.files ? `All ${g.files}` : "Open"}</a>
      </h3>
      {files.length ? (
        <ul className="rt-mini">
          {files.map((f) => (
            <li key={f.path}>
              <a href={groupHref(g, `files/${f.path}`)} title={f.path}>
                <Icon name={isImage(f.path) ? "image" : "file"} />
                <span>
                  <b>{fileBase(f.path)}</b>
                  <small>
                    {fileDir(f.path) ? `${fileDir(f.path)}/, ` : ""}
                    {agoText(f.at)} by {groupBy(f.by)}
                  </small>
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted rail-empty">{d ? (isIn ? "Nothing in it yet. Threads in the group write here, and you can add files." : "Nothing in it yet.") : "Loading…"}</p>
      )}
      {isIn && !g.archived ? (
        <button className="btn btn--sm btn--line gr-add-files" type="button" onClick={() => groupUpload(g)}>
          <Icon name="plus" />
          Add files
        </button>
      ) : null}
    </section>
  );
}

// The right of a group: its tasks, pages and notes (its owner's, which everyone in it sees), its WIP (its owner's alone),
// and Broadcast, which anyone in it sends.
export function groupRight(g: GroupRow, d: GroupView | null) {
  if (!groupIn(g)) return [];
  const mine = groupMine(g);
  return [
    { key: "elsewhere", node: mine ? <ThreadsElsewhere kind="group" id={g.id} card /> : null },
    { key: "tasks", node: mine ? <GroupTasks g={g} /> : <OwnersTasks g={g} d={d} /> },
    { key: "wips", node: mine ? <GroupWipCard g={g} /> : null },
    { key: "pages", node: <GroupThingsCard g={g} kind="page" /> },
    { key: "docs", node: <GroupThingsCard g={g} kind="note" /> },
    { key: "notes", node: <BroadcastCard g={g} d={d} /> },
  ];
}

// Broadcast: a box that sends a message to every thread of yours in the group that isn't archived (each as if you'd written
// it there, told it went to the whole group), and the latest ones sent, each deletable by its owner or by whoever
// sent it. Someone else's threads in it hear it with the next message each gets. An agent of yours named in it is put in
// the group, and starts a thread there when it has none, as a preset named in it does. To more than BROADCAST_ASK threads,
// it asks once more first, in the card: each one it reaches starts a turn, an ended one too.
const BROADCAST_ASK = 10;
function BroadcastCard({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const me = useApp((s) => s.me?.username);
  useApp((s) => s.rows);
  const [text, setText] = useDraft(`group-note:${g.id}`);
  const [sending, setSending] = useState(false);
  const [ask, setAsk] = useState(false);
  const live = groupThreads(g).filter((s) => !s.archived);
  const reach = live.filter((s) => s.mine !== false && !s.talk && threadCapsOf(s).replies);
  const others = live.filter((s) => !reach.includes(s));
  const mine = groupMine(g);
  const notes = d?.notes || [];
  const box = useRef<HTMLElement>(null);
  const send = async (said = text) => {
    const t = said.trim();
    if (!t) return box.current?.focus();
    if (sending) return;
    if (reach.length > BROADCAST_ASK && !ask) return setAsk(true);
    setAsk(false);
    setSending(true);
    try {
      // The first alone: a machine that keeps your passkeys asks for one once, and the rest go with this browser's key.
      const one = async (s: Thread) => ((await post(`/api/sessions/${encodeURIComponent(s.id)}/messages`, { text: t, files: [], broadcast: g.id })).ok ? s.id : null);
      const first = reach.length ? await one(reach[0]) : null;
      const told = [first, ...(await Promise.all(reach.slice(1).map(one)))].filter(Boolean);
      const res = await post<{ reaches?: string[]; starts?: string[] }>(`/api/groups/${encodeURIComponent(g.id)}/notes`, { text: t, told, ...rolesPicked(`group:${g.id}`) });
      if (!res.ok && !told.length) return;
      // An agent of yours named in what you said, with no thread in the group yet, answers in a new one. One at a time, as
      // each may ask for your passkey.
      const began: string[] = [];
      for (const agent of res.data?.starts || []) if ((await post("/api/launch", { prompt: t, agent, group: g.id })).ok) began.push(agentOf(agent).name);
      // So does a preset of yours named in it, with no thread of its own there.
      const labels = live.map((s) => s.label || "").filter(Boolean);
      const named = namesIn(t, [...getPresets().list.map((p) => p.bird), ...labels]);
      for (const p of getPresets().list)
        if (named.includes(p.bird.toLowerCase()) && !labels.some((l) => samePresetName(l.replace(/ \d+$/, ""), p.bird)) && (await post("/api/launch", { prompt: t, group: g.id, ...presetGuestBody(p) })).ok) {
          began.push(p.bird);
          void presetUsed(p.bird);
        }
      setText("");
      forgetRoles(`group:${g.id}`);
      const missed = reach.length - told.length;
      const later = res.data?.reaches?.length ? ` ${res.data.reaches.join(", ")} will get your message with their next one.` : "";
      toast(`${told.length ? `Sent to ${plural(told.length, "thread")}.` : "Sent."}${missed ? ` Couldn't send to ${plural(missed, "thread")}.` : ""}${began.length ? ` Started ${listWords(began)}.` : ""}${later}`);
      loadGroup();
    } finally {
      setSending(false);
    }
  };
  // Deleting one: threads that got it keep it.
  const drop = async (id: string) => {
    if ((await post(`/api/groups/${encodeURIComponent(g.id)}/notes/${encodeURIComponent(id)}/delete`)).ok) loadGroup();
  };
  const names = (list: Thread[]) => (list.length > 4 ? `${list.slice(0, 3).map((s) => threadName(s)).join(", ")} and ${list.length - 3} more` : list.map((s) => threadName(s)).join(", "));
  return (
    <section className="card rail-card gnotes">
      <h3 className="rail-h">Broadcast</h3>
      {g.archived || !canEdit(g) ? null : (
        <form
          className="gnote-form"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <SendBox presets draft={`group-note:${g.id}`} stageKey={null} face={false} placeholder="Message every thread, or @ an agent" label="Message to every thread in the group" boxRef={box} onInput={() => setAsk(false)} onKeyDown={(e) => e.key === "Escape" && ask && setAsk(false)} onSend={(t) => void send(t)}>
            <SendButton off={sending} />
          </SendBox>
          {ask ? (
            <div className="gnote-ask" role="alert">
              <p>Each of the {plural(reach.length, "thread")} starts a turn, the ended ones too.</p>
              <div className="gnote-ask-acts">
                <button className="btn btn--sm btn--dark" type="submit" autoFocus>
                  Send to {plural(reach.length, "thread")}
                </button>
                <button className="btn btn--sm btn--line" type="button" onClick={() => setAsk(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              <MentionRoles box={`group:${g.id}`} named={namedIn(text)} on={{ kind: "group", agents: d?.agents, most: groupMine(g) ? "own" : d?.agents_most }} />
              <p className="compose-reach">
                {reach.length ? `To ${names(reach)}.` : "No threads yet."}
                {others.length ? ` To ${names(others)} with their next message.` : ""}
              </p>
            </>
          )}
        </form>
      )}
      {notes.slice(0, 6).map((n) => (
        <div className="gnote" key={n.id}>
          <ByFace by={n.by} size="av--sm" />
          <div className="gnote-who">
            <b>{groupBy(n.by).replace(/^you$/, "You")}</b>
            <span>{agoText(n.at)}</span>
            {n.told?.length ? <span>to {plural(n.told.length, "thread")}</span> : null}
            {n.for && threadRow(n.for) ? <span className="to">for {threadName(threadRow(n.for))}</span> : null}
            {mine || n.by?.user === me ? (
              <button className="icon-btn" type="button" aria-label="Delete it" title="Delete it: threads that got it keep it" onClick={() => drop(n.id)}>
                <Icon name="x" />
              </button>
            ) : null}
          </div>
          <p>{plainMentions(n.text)}</p>
        </div>
      ))}
    </section>
  );
}

// Its owner's tasks in it, to anyone else in it: each opens on its own page.
function OwnersTasks({ g, d }: { g: GroupRow; d: GroupView | null }) {
  const tasks = d?.task_list || [];
  if (!tasks.length) return null;
  return (
    <section className="card rail-card gwip">
      <h3 className="rail-h">
        <span>
          Tasks<span className="n">{tasks.length}</span>
        </span>
      </h3>
      <ul className="gwips">
        {tasks.map((t) => (
          <li key={t.id}>
            <a href={taskHref(t.id)}>
              <span className="wip-dot">
                <Icon name="tasks" />
              </span>
              <span className="t">{t.text}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
// Who'll see one of yours once it's in the group, before it goes (groups.ts's groupAsk): in the card it's put in from.
function SeeFirst({ g, kind }: { g: GroupRow; kind: "page" | "note" | "task" }) {
  const ask = useGroupUi((s) => (s.ask?.gid === g.id && s.ask.kind === kind ? s.ask : null));
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ask) go.current?.focus({ preventScroll: true });
  }, [ask]);
  if (!ask) return null;
  const close = () => useGroupUi.setState({ ask: null });
  return (
    <div className="gnote-ask" role="alertdialog" aria-label={`Put "${ask.title}" in ${g.name}`} onKeyDown={(e) => e.key === "Escape" && close()}>
      <p>
        {listWords(ask.readers.map((u) => `@${u}`))} will see "{ask.title}".
      </p>
      <div className="gnote-ask-acts">
        <button
          ref={go}
          className="btn btn--sm btn--dark"
          type="button"
          onClick={() => {
            close();
            ask.run();
          }}
        >
          Put in {g.name}
        </button>
        <button className="icon-btn" type="button" aria-label="Close" title="Close" onClick={close}>
          <Icon name="x" />
        </button>
      </div>
    </div>
  );
}

// A group's tasks are yours, in it, and the ones on its threads (sent to one, or left by one), as Tasks narrowed to
// the group has them: the open ones in your order, then the ones done lately. You add, tick, edit, send and reorder
// them here as on your list, bring in one you already have (its Add a task box finds them), and its threads are told
// the ones in it (ab_tasks ticks them off). Sending one starts its thread in the group.
function GroupTasks({ g }: { g: GroupRow }) {
  const data = useApp((s) => s.data);
  const shown = useGroupUi((s) => !!s.tasksDone[g.id]);
  const key = `group-task-${g.id}`;
  const [text, setText] = useDraft(key);
  useApp((s) => s.rows);
  const on = (data?.tasks || []).filter((t) => tasksLens.of.group(t).includes(g.id));
  const open = on.filter(ticked).sort((a, b) => a.rank - b.rank);
  const done = on.filter((t) => !ticked(t)).sort((a, b) => String(b.done_at).localeCompare(String(a.done_at)));
  const find = !g.archived && openTasks().filter((t) => t.group !== g.id).length > 0;
  // A new task in the group: what's typed, or nothing (the box blurs).
  const add = () => {
    const t = text.trim();
    if (!t) return void (document.activeElement as HTMLElement | null)?.blur();
    addTask(key, { text: t, group: g.id });
  };
  const row = (t: (typeof on)[number]) => <TaskRowItem key={t.id} t={t} chip short page group={false} />;
  const tick = <span className="tick-box" aria-hidden="true"></span>;
  return (
    <section className="card rail-card tasks" id="tasks">
      <h3 className="rail-h">
        <span>
          Tasks{open.length ? <span className="n">{open.length}</span> : null}
        </span>
        <span className="rail-acts">
          <a href={scopeHref("tasks", { ...NO_SCOPE, group: [g.id] })}>See all</a>
        </span>
      </h3>
      {g.archived ? null : find ? (
        <FindBox kind="task" gid={g.id} className="task-add" placeholder="Add a task, or find one of yours" label="Add a task to the group" listLabel="Your other tasks" value={text} setValue={setText} onAdd={add} before={tick} />
      ) : (
        <form
          className="task-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          {tick}
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setDraft(key, "");
              e.currentTarget.blur();
            }}
            placeholder="Add a task"
            maxLength={500}
            aria-label="Add a task to the group"
            autoComplete="off"
          />
        </form>
      )}
      <SeeFirst g={g} kind="task" />
      {open.length ? (
        <ul className="task-list" data-task-list>
          {open.map(row)}
        </ul>
      ) : (
        <p className="muted rail-empty">{done.length ? "All done." : "Nothing to do in it yet. Threads in the group are told the tasks, and tick them off."}</p>
      )}
      {done.length ? (
        <div className="tasks-foot">
          <button type="button" aria-expanded={shown} onClick={() => useGroupUi.setState((s) => ({ tasksDone: { ...s.tasksDone, [g.id]: !shown } }))}>
            {done.length} done
          </button>
        </div>
      ) : null}
      {shown && done.length ? <ul className="task-list task-list--done">{done.map(row)}</ul> : null}
    </section>
  );
}

// On the right of a group, under its tasks: the open ones first, then the ones landed, merged or closed, folded. One
// you put in it comes out with its ×; one its threads work on is in it while they are; and every pull request its
// threads linked is in it, the ones that aren't WIP here as a link to GitHub.
function GroupWipCard({ g }: { g: GroupRow }) {
  useApp((s) => s.data);
  useApp((s) => s.rows);
  const shown = useGroupUi((s) => !!s.wipsDone[g.id]);
  const { list, gone, prs } = groupWips(g);
  const open = list.filter((x) => x.state !== "clear").sort(wipOrder);
  const prsOpen = prs.filter(groupPrOpen);
  const prsDone = prs.filter((p) => !groupPrOpen(p));
  const clear = list.filter((x) => x.state === "clear").sort(wipOrder);
  // Taking one you put in it out.
  const takeOut = async (id: string) => {
    if ((await post(`/api/groups/${encodeURIComponent(g.id)}/wips`, { wip: { id }, remove: true })).ok) toast(`Out of ${g.name}.`);
  };
  const out = (w: { id: string }) =>
    g.archived ? null : (
      <button className="icon-btn" type="button" aria-label="Take it out of the group" title="Take it out of the group" onClick={() => takeOut(w.id)}>
        <Icon name="x" />
      </button>
    );
  const row = (x: Wip) => {
    const put = wipPutIn(x)?.g.id === g.id ? wipPutIn(x).w : null;
    const on = x.posts.find((s) => s.group === g.id);
    return (
      <li key={x.id} style={hueVars(x.posts[0]?.agent || "claude")}>
        <a href={wipHref(x)} title={`${wipWhy(x)}. ${put ? "You put it in the group" : `${threadLabelled(on)} works on it`}`}>
          <WipDot w={x} />
          <span className="t">{x.title}</span>
          <span className="m">{wipMeta(x)}</span>
        </a>
        {put ? out(put) : null}
      </li>
    );
  };
  const goneRow = (w: (typeof gone)[number]) => (
    <li key={w.id} className="is-gone">
      <span className="gw-row" title={`${w.kind === "pr" ? `Pull request ${w.ref}` : `The branch ${w.ref}`}: not WIP anywhere now`}>
        <span className="wip-dot">
          <Icon name="check" />
        </span>
        <span className="t">{w.title || w.ref}</span>
        <span className="m">{w.kind === "pr" ? w.ref : "gone"}</span>
      </span>
      {out(w)}
    </li>
  );
  // One its threads linked that isn't WIP here: to GitHub, with the thread that linked it.
  const prRow = (p: GroupPr) => (
    <li key={p.url} className={groupPrOpen(p) ? undefined : "is-gone"} style={hueVars(p.post.agent || "claude")}>
      <a href={p.url} target="_blank" rel="noopener" title={`${p.repo ? `${p.repo} ` : ""}#${p.number}${p.state ? `, ${p.state}` : ", not read from GitHub yet"}. ${threadName(p.post)} linked it`}>
        <span className="wip-dot">
          <Icon name={p.state === "merged" ? "merge" : p.state === "closed" ? "x" : "branch"} />
        </span>
        <span className="t">{p.title || `${p.repo ? `${p.repo} ` : ""}#${p.number}`}</span>
        <span className="m">{p.state === "merged" ? "merged" : p.state === "closed" ? "closed" : `#${p.number}`}</span>
      </a>
    </li>
  );
  const done = clear.length + gone.length + prsDone.length;
  const openN = open.length + prsOpen.length;
  const [typed, setTyped] = useState("");
  return (
    <section className="card rail-card gwip">
      <h3 className="rail-h">
        <span>
          Pull requests{openN ? <span className="n">{openN}</span> : null}
        </span>
        <span className="rail-acts">
          <a href={scopeHref("worktrees", { ...NO_SCOPE, group: [g.id] })}>See all</a>
        </span>
      </h3>
      {g.archived || !wipsToAdd(g).length ? null : (
        <FindBox
          kind="wip"
          gid={g.id}
          className="task-add wip-add"
          placeholder="Add a pull request or branch"
          label="Put a branch or pull request in the group"
          listLabel="Your branches and pull requests"
          value={typed}
          setValue={setTyped}
          before={
            <span className="ico" aria-hidden="true">
              <Icon name="plus" />
            </span>
          }
        />
      )}
      {openN ? (
        <ul className="gwips">
          {open.map(row)}
          {prsOpen.map(prRow)}
        </ul>
      ) : (
        <p className="muted rail-empty">{done ? "Nothing open." : "No branches or pull requests in it yet. The ones its threads work on show here too."}</p>
      )}
      {done ? (
        <div className="tasks-foot">
          <button type="button" aria-expanded={shown} onClick={() => useGroupUi.setState((s) => ({ wipsDone: { ...s.wipsDone, [g.id]: !shown } }))}>
            {done} landed, merged or closed
          </button>
        </div>
      ) : null}
      {shown && done ? (
        <ul className="gwips">
          {clear.map(row)}
          {gone.map(goneRow)}
          {prsDone.map(prRow)}
        </ul>
      ) : null}
    </section>
  );
}

// Its pages, or its notes (Notes): the ones you put in it, each with its × to take it out, and the ones its threads
// keep (a page) or made (a note); a box to put one of yours in it, or make a new one in it. Its threads are told the
// ones you put in it.
function GroupThingsCard({ g, kind }: { g: GroupRow; kind: "page" | "note" }) {
  useApp((s) => s.data);
  useApp((s) => s.rows);
  const [typed, setTyped] = useState("");
  const { list, gone } = groupThings(g, kind);
  const words = kind === "page" ? "Dashboards & apps" : "Docs";
  const one = kind === "page" ? "dashboard" : "doc";
  const href = (id: string) => (kind === "page" ? pageHref(id) : noteHref(id));
  const mine = groupMine(g);
  if (!mine && !list.length) return null;
  const out = (id: string, title: string) =>
    g.archived || !mine ? null : (
      <button className="icon-btn" type="button" aria-label="Take out" title="Take out" onClick={() => groupThingPut(g, kind, id, title, true)}>
        <Icon name="x" />
      </button>
    );
  const add = () => {
    const t = typed.trim();
    if (!t) return void (document.activeElement as HTMLElement | null)?.blur();
    setTyped("");
    void groupThingNew(g, kind, t);
  };
  return (
    <section className="card rail-card gwip gthings">
      <h3 className="rail-h">
        <span>
          {words}
          {list.length ? <span className="n">{list.length}</span> : null}
        </span>
        {mine ? (
          <span className="rail-acts">
            <a href={artifactsHref(kind === "page" ? "" : "doc", "mine")}>All yours</a>
          </span>
        ) : null}
      </h3>
      {g.archived || !mine ? null : (
        <FindBox
          kind={kind}
          gid={g.id}
          className="task-add wip-add"
          placeholder={thingsToAdd(g, kind).length ? `Add a ${one}, or find one of yours` : `Add a ${one}`}
          label={`Put a ${one} in the group`}
          listLabel={`Your ${one}s`}
          value={typed}
          setValue={setTyped}
          onAdd={add}
          before={
            <span className="ico" aria-hidden="true">
              <Icon name="plus" />
            </span>
          }
        />
      )}
      <SeeFirst g={g} kind={kind} />
      {list.length || (mine && gone.length) ? (
        <ul className="gwips">
          {list.map((x) => (
            <li key={x.id} style={x.by ? hueVars(x.by.agent || "claude") : undefined}>
              <a href={href(x.id)} title={`${x.title}. ${x.put ? `From ${mine ? "you" : `@${g.owner}`}` : `${kind === "page" ? "Kept" : "Made"} by ${threadLabelled(x.by)}`}`}>
                <ThingFace kind={kind} of={x} className="gi-ico" />
                <span className="t">{x.title}</span>
                <span className="m">{x.put ? agoText(x.at) : threadLabelled(x.by)}</span>
              </a>
              {x.put ? out(x.id, x.title) : null}
            </li>
          ))}
          {(mine ? gone : []).map((x) => (
            <li key={x.id} className="is-gone">
              <span className="gw-row" title={`${x.title}: archived, or not yours to see now`}>
                <span className="gi-ico" aria-hidden="true">
                  {kind === "page" ? "📊" : "📄"}
                </span>
                <span className="t">{x.title}</span>
                <span className="m">archived</span>
              </span>
              {out(x.id, x.title)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted rail-empty">{kind === "page" ? "No dashboards or apps yet." : "No docs yet."}</p>
      )}
    </section>
  );
}
