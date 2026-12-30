// Other people, as your page knows them through your contacts connection (server/contacts-connection.ts): who each is
// on the relay, and what they sent you. storage.use(PeopleTables).
//
//   remote_people   a person on another agentbook: their row in users (user_id), their relay account (who they are),
//                   the handle they go by (their own word: not unique), connection key, and their card as their
//                   agentbook last gave it
//   remote_records  what they publish that you may see (server/publish.ts's lists, in their words), by its id on
//                   their page: kept to show, never given to your agents; `author` is who wrote it (their account),
//                   `mentions` whom it names (accounts), `named_at` since when it names you (null while it
//                   doesn't), `seen` when their agentbook last said it's still yours to see (a copy not heard of for 14
//                   days goes)
//   remote_comments what people elsewhere wrote on your threads, each in its person's card there: never sent to its
//                   agent unless you send it on (`passed`); held until you do, reject it (`rejected`) or take it down,
//                   or, on a thread of your own, which has no agent, reply to them (`kept`)
//   comment_replies what you wrote back in someone's card on a thread of yours (`user_id` theirs; `comment` the
//                   latest of theirs it answers), which everyone who gets the thread gets
//   space_people    people elsewhere you asked into a group, task, page or note of yours (`space`: group:<id>, …),
//                   and whether they said yes (asked, in)
//   spaces_in       the ones of other people's you're asked into or in, by their home (its owner's user id)
//   space_threads   your threads you put in one of those, which go to its home as they change
//   contact_sees    what each person sees of yours (server/api/sees.ts), a row a thing: since when (`at`; null: before
//                   this was kept), what shows it to them (`way`, as JSON), and whether you've been told and dealt with
//                   it (`done`)
//   email_invites   your invites by email (server/api/email-invites.ts), waiting at the relay for whoever signs in with
//                   the address: the code your agentbook made up, which their answer brings back, the relay's id, and
//                   when they accepted on its page (`accepted`), if their agentbook hasn't answered yet
//   invites_in      an invite by email someone left for you, as your contacts connection took it from the relay: their
//                   row (user_id), the code your yes takes back to them, and whether you've answered (`answered`),
//                   until the relay has let go of it
//   shares_waiting  what you shared with someone you invited who isn't your contact yet (server/api/invited.ts): who
//                   (`who`: their user id, or the address an invite by email went to), on what (`space`, as
//                   space_people's, or thread:<id>, agent:<id>, or launch:<id> for a thread that hasn't started) and with
//                   what role, by whom (`owner`). It goes out as they become your contact, and goes with the invite
// A record that came to be passed on (a thread someone put in a group of yours) keeps it as it came (`item`): its
// author's signature holds only over what they signed.

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";

export type RemotePersonRow = {
  user_id: string;
  acct: string;
  handle: string;
  door_key: string;
  name: string | null;
  bio: string | null;
  picture: string | null;
  card_at: string | null;
  seen: string | null;
};
export type RemoteRecordRow = {
  owner: string;
  rid: string;
  type: string;
  v: string;
  body: string;
  space: string | null;
  author: string | null;
  mentions: string | null;
  seen: string;
  got: string;
  item?: string | null;
  named_at?: string | null;
};
export type RemoteCommentRow = {
  id: string;
  thread: string;
  user_id: string;
  text: string;
  at: string;
  passed: string | null;
  answer: string | null;
  author: string | null;
  answer_at: string | null;
  kept: string | null;
  rejected?: string | null;
};
export type CommentReplyRow = { id: string; thread: string; user_id: string; comment: string; text: string; at: string };
export type SpacePersonRow = { space: string; user_id: string; state: "asked" | "in"; at: string; role: string | null };
export type ContactSeesRow = { user_id: string; kind: string; id: string; at: string | null; way: string | null; done: number };
export type EmailInviteRow = { code: string; email: string; relay_id: string | null; at: string; expires: string; sent: number; accepted?: string | null };
export type ShareWaitingRow = { owner: string; space: string; who: string; role: string; at: string };
export type InviteInRow = { user_id: string; code: string; at: string; answered?: number };
export type SpaceInRow = { home: string; space: string; name: string | null; state: "asked" | "in"; at: string; role: string | null; agents?: string | null };

export class PeopleTables {
  static id = "people";
  static schema = [
    `create table remote_people (user_id text primary key, acct text not null unique, handle text not null, door_key text not null, name text, bio text, picture text, card_at text, seen text);
     create table remote_records (owner text not null, rid text not null, type text not null, v text not null, body text not null, space text, author text, mentions text, seen text not null, got text not null, primary key (owner, rid));
     create index remote_records_type on remote_records (type, owner);
     create table remote_comments (id text primary key, thread text not null, user_id text not null, text text not null, at text not null, passed text, answer text);
     create index remote_comments_thread on remote_comments (thread);`,
    `create table remote_follows (owner text not null, agent text not null, level text, ask text, ask_at text, at text not null, primary key (owner, agent));`,
    `alter table remote_records add column item text;
     alter table remote_comments add column author text;
     alter table remote_comments add column answer_at text;
     create table space_people (space text not null, user_id text not null, state text not null, at text not null, primary key (space, user_id));
     create table spaces_in (home text not null, space text not null, name text, state text not null, at text not null, primary key (home, space));
     create table space_threads (home text not null, space text not null, thread text not null, at text not null, v text, primary key (home, space, thread));`,
    // Following is your feed alone now: an agent of theirs is in agent_follows, as r:<owner>:<id>.
    `drop table remote_follows;`,
    // Canonical thread links (#thread/<acct>/<id>) resolve passed-on group threads by their author's account.
    `create index remote_records_author on remote_records (author, type);`,
    // Since when a record names you: a new version of the thread isn't a new mention (people-things.ts's bell).
    `alter table remote_records add column named_at text;`,
    // Someone's comment opens a card of theirs on the thread, held for you; what you write back there is a reply of its
    // own (many per person), not one answer per comment. An answer already given is the first reply, under the id it
    // went out with; what came before this was seen in the People lane, so none of it is held.
    `alter table remote_comments add column kept text;
     create table comment_replies (id text primary key, thread text not null, user_id text not null, comment text not null, text text not null, at text not null);
     create index comment_replies_thread on comment_replies (thread);
     insert into comment_replies (id, thread, user_id, comment, text, at) select id || '.a', thread, user_id, id, answer, answer_at from remote_comments where answer is not null and answer_at is not null;
     update remote_comments set kept = coalesce(answer_at, at) where passed is null;`,
    // What someone may do in a page or a doc they're asked into (plugin/shared/roles.ts): what you picked for them, and
    // what they picked for you. None: change it, as before there were roles.
    `alter table space_people add column role text;
     alter table spaces_in add column role text;`,
    // The agents of yours on a page of theirs (plugin/shared/agents-on.ts), each by its machine and its id there: their
    // agentbook doesn't know your agents.
    `alter table spaces_in add column agents text;`,
    // What each person sees of yours, so what's new to one can be told from what they saw already.
    `create table contact_sees (user_id text not null, kind text not null, id text not null, at text, way text, done integer not null default 0, primary key (user_id, kind, id));`,
    // Invites by email: yours, waiting at the relay, and someone's to you, taken from it.
    `create table email_invites (code text primary key, email text not null unique, relay_id text, at text not null, expires text not null, sent integer not null default 0);
     create table invites_in (user_id text primary key, code text not null, at text not null, answered integer not null default 0);`,
    // When you rejected one, which its agent never gets.
    `alter table remote_comments add column rejected text;`,
    // When someone accepted your invite by email on the relay's page, before their agentbook answers.
    `alter table email_invites add column accepted text;`,
    // What someone you invited gets once they accept.
    `create table shares_waiting (owner text not null, space text not null, who text not null, role text not null, at text not null, primary key (space, who));
     create index shares_waiting_who on shares_waiting (who);`,
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // ---------- people ----------
  person(userId: string): RemotePersonRow | null {
    const r = this.#db.prepare("select * from remote_people where user_id = ?").get(userId) as RemotePersonRow | undefined;
    return r ? { ...r } : null;
  }
  byAcct(acct: string): RemotePersonRow | null {
    const r = this.#db.prepare("select * from remote_people where acct = ?").get(acct) as RemotePersonRow | undefined;
    return r ? { ...r } : null;
  }
  people(): RemotePersonRow[] {
    return (this.#db.prepare("select * from remote_people order by handle").all() as RemotePersonRow[]).map((r) => ({ ...r }));
  }
  putPerson(p: Pick<RemotePersonRow, "user_id" | "acct" | "handle" | "door_key">): void {
    this.#db.prepare("insert into remote_people (user_id, acct, handle, door_key) values (?, ?, ?, ?) on conflict (user_id) do update set handle = excluded.handle, door_key = excluded.door_key").run(p.user_id, p.acct, p.handle, p.door_key);
  }
  setCard(userId: string, c: { name: string | null; bio: string | null; picture: string | null }, at: string): void {
    this.#db.prepare("update remote_people set name = ?, bio = ?, picture = ?, card_at = ? where user_id = ?").run(c.name, c.bio, c.picture, at, userId);
  }
  seenNow(userId: string, at: string): void {
    this.#db.prepare("update remote_people set seen = ? where user_id = ?").run(at, userId);
  }

  // ---------- their things ----------
  record(owner: string, rid: string): RemoteRecordRow | null {
    const r = this.#db.prepare("select * from remote_records where owner = ? and rid = ?").get(owner, rid) as RemoteRecordRow | undefined;
    return r ? { ...r } : null;
  }
  // `owner` a person's (their user id), or anyone's (null); of a type, or every type.
  records(o: { owner?: string | null; type?: string | null; space?: string | null } = {}): RemoteRecordRow[] {
    const where: string[] = [];
    const args: string[] = [];
    if (o.owner) where.push("owner = ?"), args.push(o.owner);
    if (o.type) where.push("type = ?"), args.push(o.type);
    if (o.space) where.push("space = ?"), args.push(o.space);
    return (this.#db.prepare(`select * from remote_records${where.length ? ` where ${where.join(" and ")}` : ""} order by got desc`).all(...args) as RemoteRecordRow[]).map((r) => ({ ...r }));
  }
  recordsByAuthor(author: string, type: string): RemoteRecordRow[] {
    return (this.#db.prepare("select * from remote_records where author = ? and type = ? order by got desc").all(author, type) as RemoteRecordRow[]).map((r) => ({ ...r }));
  }
  putRecord(r: RemoteRecordRow): void {
    this.#db
      .prepare("insert into remote_records (owner, rid, type, v, body, space, author, mentions, seen, got, item, named_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (owner, rid) do update set type = excluded.type, v = excluded.v, body = excluded.body, space = excluded.space, author = excluded.author, mentions = excluded.mentions, seen = excluded.seen, got = excluded.got, item = excluded.item, named_at = excluded.named_at")
      .run(r.owner, r.rid, r.type, r.v, r.body, r.space, r.author, r.mentions, r.seen, r.got, r.item ?? null, r.named_at ?? null);
  }
  // What came for `space` from someone (their user id): a home's, when it was yours (`owner` its sender).
  dropSpaceRecords(owner: string, space: string): void {
    this.#db.prepare("delete from remote_records where owner = ? and space = ?").run(owner, space);
  }
  // Still theirs to show: their agentbook said so (`all`) at `at`.
  stillSeen(owner: string, rids: string[], at: string): void {
    const q = this.#db.prepare("update remote_records set seen = ? where owner = ? and rid = ?");
    for (const rid of rids) q.run(at, owner, rid);
  }
  dropRecord(owner: string, rid: string): void {
    this.#db.prepare("delete from remote_records where owner = ? and rid = ?").run(owner, rid);
  }
  // Someone's own things: not what came for a group or task you're in with them (`space`), which goes when you leave.
  dropRecordsOf(owner: string): void {
    this.#db.prepare("delete from remote_records where owner = ? and space is null").run(owner);
  }
  // Copies not heard of since `before` go: a contacts connection that never said withdraw.
  dropStale(before: string): number {
    return Number(this.#db.prepare("delete from remote_records where seen < ?").run(before).changes);
  }
  // Changes whenever what came does (a record new, changed or gone; someone's card): what's made from it is the same
  // until it does.
  stamp(): string {
    const r = this.#db.prepare("select (select count(*) from remote_records) n, (select max(got) from remote_records) got, (select count(*) from remote_people) p, (select max(card_at) from remote_people) card").get() as Record<string, unknown>;
    return JSON.stringify(r);
  }

  // ---------- comments on your threads ----------
  // One thread's, or all.
  comments(thread: string | null = null): RemoteCommentRow[] {
    const rows = thread ? this.#db.prepare("select * from remote_comments where thread = ? order by at").all(thread) : this.#db.prepare("select * from remote_comments order by at").all();
    return (rows as RemoteCommentRow[]).map((r) => ({ ...r }));
  }
  comment(id: string): RemoteCommentRow | null {
    const r = this.#db.prepare("select * from remote_comments where id = ?").get(id) as RemoteCommentRow | undefined;
    return r ? { ...r } : null;
  }
  // Comments on any of your threads since `since` (an ISO time), newest first, for the bell.
  commentsSince(since: string): RemoteCommentRow[] {
    return (this.#db.prepare("select * from remote_comments where at > ? order by at desc limit 100").all(since) as RemoteCommentRow[]).map((r) => ({ ...r }));
  }
  putComment(c: Pick<RemoteCommentRow, "id" | "thread" | "user_id" | "text" | "at" | "author">): boolean {
    return Number(this.#db.prepare("insert or ignore into remote_comments (id, thread, user_id, text, at, author) values (?, ?, ?, ?, ?, ?)").run(c.id, c.thread, c.user_id, c.text, c.at, c.author).changes) === 1;
  }
  passed(id: string, at: string): void {
    this.#db.prepare("update remote_comments set passed = ?, rejected = null where id = ?").run(at, id);
  }
  // Rejected at `at`, or held again (null).
  setRejected(id: string, at: string | null): void {
    this.#db.prepare("update remote_comments set rejected = ? where id = ?").run(at, id);
  }
  setKept(id: string, at: string): void {
    this.#db.prepare("update remote_comments set kept = ? where id = ?").run(at, id);
  }
  // Held no more: you replied to them on a thread of your own.
  keep(thread: string, uid: string, at: string): void {
    this.#db.prepare("update remote_comments set kept = ? where thread = ? and user_id = ? and passed is null and kept is null").run(at, thread, uid);
  }
  // Comments held for you, on one thread or all of them, oldest first.
  held(thread: string | null = null): RemoteCommentRow[] {
    const q = "select * from remote_comments where passed is null and kept is null and rejected is null";
    const rows = thread ? this.#db.prepare(`${q} and thread = ? order by at`).all(thread) : this.#db.prepare(`${q} order by at`).all();
    return (rows as RemoteCommentRow[]).map((r) => ({ ...r }));
  }
  dropComment(id: string): void {
    this.#db.prepare("delete from remote_comments where id = ?").run(id);
  }
  // What you wrote back, on one thread or all.
  replies(thread: string | null = null): CommentReplyRow[] {
    const rows = thread ? this.#db.prepare("select * from comment_replies where thread = ? order by at").all(thread) : this.#db.prepare("select * from comment_replies order by at").all();
    return (rows as CommentReplyRow[]).map((r) => ({ ...r }));
  }
  putReply(r: CommentReplyRow): void {
    this.#db.prepare("insert into comment_replies (id, thread, user_id, comment, text, at) values (?, ?, ?, ?, ?, ?)").run(r.id, r.thread, r.user_id, r.comment, r.text, r.at);
  }
  dropReply(id: string): void {
    this.#db.prepare("delete from comment_replies where id = ?").run(id);
  }

  // ---------- people elsewhere in your groups, tasks, pages and notes ----------
  spacePerson(space: string, uid: string): SpacePersonRow | null {
    const r = this.#db.prepare("select * from space_people where space = ? and user_id = ?").get(space, uid) as SpacePersonRow | undefined;
    return r ? { ...r } : null;
  }
  // Everyone in one (`space`), or every one someone's in (`uid`), or all.
  spacePeople(o: { space?: string; uid?: string } = {}): SpacePersonRow[] {
    const where: string[] = [];
    const args: string[] = [];
    if (o.space) where.push("space = ?"), args.push(o.space);
    if (o.uid) where.push("user_id = ?"), args.push(o.uid);
    return (this.#db.prepare(`select * from space_people${where.length ? ` where ${where.join(" and ")}` : ""} order by at`).all(...args) as SpacePersonRow[]).map((r) => ({ ...r }));
  }
  // Told of everyone put in one of yours, taken out of it, or whose state there changed (`was` and `is`: null, not in it).
  onSpace(f: (space: string, uid: string, was: string | null, is: string | null) => void): void {
    this.#onSpace.push(f);
  }
  #onSpace: ((space: string, uid: string, was: string | null, is: string | null) => void)[] = [];
  // `role`: what they'd do there (undefined: as it was).
  setSpacePerson(space: string, uid: string, state: "asked" | "in" | null, at: string, role?: string | null): void {
    const was = this.spacePerson(space, uid)?.state ?? null;
    if (!state) this.#db.prepare("delete from space_people where space = ? and user_id = ?").run(space, uid);
    else this.#db.prepare("insert into space_people (space, user_id, state, at, role) values (?, ?, ?, ?, ?) on conflict (space, user_id) do update set state = excluded.state, at = excluded.at, role = case when ? then excluded.role else space_people.role end").run(space, uid, state, at, role ?? null, role === undefined ? 0 : 1);
    if (was !== state) for (const f of this.#onSpace) f(space, uid, was, state);
  }
  spaceIn(home: string, space: string): SpaceInRow | null {
    const r = this.#db.prepare("select * from spaces_in where home = ? and space = ?").get(home, space) as SpaceInRow | undefined;
    return r ? { ...r } : null;
  }
  spacesIn(home: string | null = null): SpaceInRow[] {
    const rows = (home ? this.#db.prepare("select * from spaces_in where home = ? order by at").all(home) : this.#db.prepare("select * from spaces_in order by at").all()) as SpaceInRow[];
    return rows.map((r) => ({ ...r }));
  }
  setSpaceIn(home: string, space: string, name: string | null, state: "asked" | "in" | null, at: string, role?: string | null): void {
    if (!state) {
      this.#db.prepare("delete from spaces_in where home = ? and space = ?").run(home, space);
      this.#db.prepare("delete from space_threads where home = ? and space = ?").run(home, space);
    } else this.#db.prepare("insert into spaces_in (home, space, name, state, at, role) values (?, ?, ?, ?, ?, ?) on conflict (home, space) do update set name = coalesce(excluded.name, spaces_in.name), state = excluded.state, at = excluded.at, role = case when ? then excluded.role else spaces_in.role end").run(home, space, name, state, at, role ?? null, role === undefined ? 0 : 1);
  }
  setSpaceAgents(home: string, space: string, agents: string | null): void {
    this.#db.prepare("update spaces_in set agents = ? where home = ? and space = ?").run(agents, home, space);
  }
  spaceThreads(home: string | null = null, space: string | null = null): { home: string; space: string; thread: string; at: string; v: string | null }[] {
    const where: string[] = [];
    const args: string[] = [];
    if (home) where.push("home = ?"), args.push(home);
    if (space) where.push("space = ?"), args.push(space);
    return (this.#db.prepare(`select * from space_threads${where.length ? ` where ${where.join(" and ")}` : ""} order by at`).all(...args) as { home: string; space: string; thread: string; at: string; v: string | null }[]).map((r) => ({ ...r }));
  }
  setSpaceThread(home: string, space: string, thread: string, on: boolean, at: string): void {
    if (on) this.#db.prepare("insert or ignore into space_threads (home, space, thread, at) values (?, ?, ?, ?)").run(home, space, thread, at);
    else this.#db.prepare("delete from space_threads where home = ? and space = ? and thread = ?").run(home, space, thread);
  }
  // The version of it its home was sent last.
  setSpaceThreadV(home: string, space: string, thread: string, v: string | null): void {
    this.#db.prepare("update space_threads set v = ? where home = ? and space = ? and thread = ?").run(v, home, space, thread);
  }
  // ---------- what they see of yours ----------
  contactSees(userId?: string | null): ContactSeesRow[] {
    const q = this.#db.prepare(`select * from contact_sees${userId ? " where user_id = ?" : ""} order by user_id, kind, id`);
    return ((userId ? q.all(userId) : q.all()) as ContactSeesRow[]).map((r) => ({ ...r }));
  }
  // What you haven't dealt with yet: the lines on your Needs you.
  contactSeesNew(): ContactSeesRow[] {
    return (this.#db.prepare("select * from contact_sees where done = 0 and at is not null order by at").all() as ContactSeesRow[]).map((r) => ({ ...r }));
  }
  putContactSees(r: ContactSeesRow): void {
    this.#db.prepare("insert into contact_sees (user_id, kind, id, at, way, done) values (?, ?, ?, ?, ?, ?) on conflict (user_id, kind, id) do update set at = excluded.at, way = excluded.way, done = excluded.done").run(r.user_id, r.kind, r.id, r.at, r.way, r.done);
  }
  dropContactSees(r: Pick<ContactSeesRow, "user_id" | "kind" | "id">): void {
    this.#db.prepare("delete from contact_sees where user_id = ? and kind = ? and id = ?").run(r.user_id, r.kind, r.id);
  }
  dropContactSeesOf(userId: string): void {
    this.#db.prepare("delete from contact_sees where user_id = ?").run(userId);
  }
  // ---------- invites by email ----------
  emailInvites(): EmailInviteRow[] {
    return (this.#db.prepare("select * from email_invites order by at desc, code").all() as EmailInviteRow[]).map((r) => ({ ...r }));
  }
  emailInvite(code: string): EmailInviteRow | null {
    const r = this.#db.prepare("select * from email_invites where code = ?").get(code) as EmailInviteRow | undefined;
    return r ? { ...r } : null;
  }
  // One an address: a new one takes the place of what was there for it. One accepted stays so, whatever a copy from
  // before says. What waits for the address stays too, unless the invite there was ran out.
  putEmailInvite(r: EmailInviteRow): void {
    this.#db.prepare("delete from shares_waiting where who = ? and not exists (select 1 from email_invites where email = ? and expires > ?)").run(r.email, r.email, r.at);
    this.#db.prepare("delete from email_invites where email = ? and code != ?").run(r.email, r.code);
    this.#db.prepare("insert into email_invites (code, email, relay_id, at, expires, sent, accepted) values (?, ?, ?, ?, ?, ?, ?) on conflict (code) do update set email = excluded.email, relay_id = excluded.relay_id, at = excluded.at, expires = excluded.expires, sent = excluded.sent, accepted = coalesce(excluded.accepted, accepted)").run(r.code, r.email, r.relay_id, r.at, r.expires, r.sent, r.accepted ?? null);
  }
  // With what waits for its address.
  dropEmailInvite(code: string): void {
    this.#db.prepare("delete from shares_waiting where who = (select email from email_invites where code = ?)").run(code);
    this.#db.prepare("delete from email_invites where code = ?").run(code);
  }
  invitesIn(): InviteInRow[] {
    return (this.#db.prepare("select * from invites_in order by at, user_id").all() as InviteInRow[]).map((r) => ({ ...r }));
  }
  inviteIn(userId: string): InviteInRow | null {
    const r = this.#db.prepare("select * from invites_in where user_id = ?").get(userId) as InviteInRow | undefined;
    return r ? { ...r } : null;
  }
  putInviteIn(r: InviteInRow): void {
    this.#db.prepare("insert into invites_in (user_id, code, at, answered) values (?, ?, ?, ?) on conflict (user_id) do update set code = excluded.code, at = excluded.at, answered = excluded.answered").run(r.user_id, r.code, r.at, r.answered ? 1 : 0);
  }
  answerInviteIn(userId: string): void {
    this.#db.prepare("update invites_in set answered = 1 where user_id = ?").run(userId);
  }
  dropInviteIn(userId: string): void {
    this.#db.prepare("delete from invites_in where user_id = ?").run(userId);
  }
  // ---------- what waits for someone you invited ----------
  sharesWaiting(): ShareWaitingRow[] {
    return (this.#db.prepare("select * from shares_waiting order by at, space, who").all() as ShareWaitingRow[]).map((r) => ({ ...r }));
  }
  putShareWaiting(r: ShareWaitingRow): void {
    this.#db.prepare("insert into shares_waiting (owner, space, who, role, at) values (?, ?, ?, ?, ?) on conflict (space, who) do update set owner = excluded.owner, role = excluded.role").run(r.owner, r.space, r.who, r.role, r.at);
  }
  dropShareWaiting(space: string, who: string): boolean {
    return Number(this.#db.prepare("delete from shares_waiting where space = ? and who = ?").run(space, who).changes) > 0;
  }
  // The address someone was invited by is them (their user id), and a thread that was to start is the one it is now.
  // Something they have already keeps what's there.
  moveSharesWaiting(from: { who: string } | { space: string }, to: string): void {
    const [col, was] = "who" in from ? ["who", from.who] : ["space", from.space];
    this.#db.prepare(`update or ignore shares_waiting set ${col} = ? where ${col} = ?`).run(to, was);
    this.#db.prepare(`delete from shares_waiting where ${col} = ?`).run(was);
  }
}
