#!/usr/bin/env node
// A thread's files on the messages they came with (web/components/thread/msg-pics.ts): those its agent sends on
// their own go in its reply; until it replies, they share a message of their own. Anything from someone else between
// them keeps them out of it.
// And a card's latest messages (plugin/shared/store.ts latestSaid): its last three, with the files its agent sent in
// their turns, so the reply it shows has all of them.
// Run: node test/msg-pics.ts

import { latestFiles, latestSaid } from "../plugin/shared/store.ts";
import type { FileRecord } from "../plugin/shared/types.ts";
import { foldPics, knownFiles, namedFiles } from "../web/components/thread/msg-pics.ts";
import type { Message, Thread } from "../web/lib/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}`);
  if (!cond) failures++;
};

const file = (id: string, name: string, more: object = {}) => ({ id, post: "p", from: "agent" as const, name, title: name, size: 10, draft: false, at: "2026-12-01T10:00:00Z", ...more });
let tick = 0;
const msg = (id: string, more: Partial<Message> & { guest?: string }): Message => ({ id, post: "p", from: "agent", via: "dash", text: "", file_id: null, files: [], at: new Date(Date.UTC(2026, 11, 1, 10, 0, tick++)).toISOString(), ...more });
const thread = { id: "p", last_files: [file("f1", "a.png"), file("f2", "b.jpg"), file("f3", "notes.md")], last_pictures: [file("f4", "c.webp"), file("f5", "d.png", { draft: true })] } as unknown as Thread;
const known = knownFiles(thread, [file("f6", "e.gif")]);
// A card's thread has `files` as a count: passed along as if it were its files, it's none, and nothing throws.
check(knownFiles({ ...thread, files: 3 } as unknown as Thread, 3 as unknown as null).size === knownFiles(thread).size, "a count for files is no files");
const ids = (m: Message) => (m.files || []).map((f) => f.id).join();

check(known.size === 6 && known.get("f6")?.name === "e.gif" && known.get("f4")?.name === "c.webp", "a thread's files are known from its page's list and its card's latest files and pictures");
check(knownFiles({ id: "p", files: [file("f7", "clip.mp4")] } as unknown as Thread).get("f7")?.name === "clip.mp4", "and from the list a thread has itself, as its page and its tab have it");

const turn = foldPics([msg("you", { from: "human", text: "show me" }), msg("a", { file_id: "f1" }), msg("b", { file_id: "f2" }), msg("c", { file_id: "f4" }), msg("reply", { text: "Here they are." })], known);
check(turn.length === 2 && turn[1].id === "reply" && turn[1].text === "Here they are." && ids(turn[1]) === "f1,f2,f4", "pictures its agent sent in a turn go in its reply, in order");
check(turn[0].text === "show me" && !turn[0].files.length, "your message stays as it was");

const going = foldPics([msg("you", { from: "human", text: "show me" }), msg("a", { file_id: "f1" }), msg("b", { file_id: "f2" })], known);
check(going.length === 2 && going[1].id === "a" && going[1].file_id === null && ids(going[1]) === "f1,f2", "before it replies, they share a message of their own, the first's");

const cut = foldPics([msg("a", { file_id: "f1" }), msg("you", { from: "human", text: "stop" }), msg("reply", { text: "Stopped." })], known);
check(cut.length === 3 && ids(cut[0]) === "f1" && !cut[2].files.length, "a message of yours between them and a reply keeps them out of it");

const videos = foldPics([msg("you", { from: "human", text: "Where's the video?" }), msg("a", { file_id: "v1" }), msg("b", { file_id: "v2" }), msg("reply", { text: "Attached both here." })], knownFiles({ id: "p" } as unknown as Thread, [file("v1", "cut.mp4"), file("v2", "cut-hands.mp4")]));
check(videos.length === 2 && videos[1].id === "reply" && ids(videos[1]) === "v1,v2", "so do its other files: a reply that says it attached two videos has both");

const mixed = foldPics([msg("a", { file_id: "f1" }), msg("b", { file_id: "f3" }), msg("reply", { text: "Done." })], known);
check(mixed.length === 1 && ids(mixed[0]) === "f1,f3", "a picture and a file go in it together, in order");

const page = foldPics([msg("a", { file_id: "c1" }), msg("reply", { text: "Done." })], knownFiles({ id: "p" } as unknown as Thread, [file("c1", "page.html", { artifact: "https://claude.ai/artifact/x" })]));
check(page.length === 2 && page[0].file_id === "c1", "a claude.ai artifact's copy stays on its own, where it shows as a page");

const doc = foldPics([msg("a", { from: "human", file_id: "f3" }), msg("b", { from: "human", file_id: "f1" })], known);
check(doc.length === 2 && doc[0].file_id === "f3", "a file of yours that isn't a picture stays its own message");

const draft = foldPics([msg("a", { file_id: "f5" }), msg("reply", { text: "Done." })], known);
check(draft.length === 2 && draft[0].file_id === "f5", "a draft stays on its own, where its chip says it's a draft");

const unknown = foldPics([msg("a", { file_id: "nope" }), msg("reply", { text: "Done." })], known);
check(unknown.length === 2 && unknown[0].file_id === "nope", "a file that isn't loaded stays on its own");

const yours = foldPics([msg("a", { from: "human", file_id: "f1" }), msg("b", { from: "human", files: [{ id: "f2", name: "b.jpg", size: 10 }] }), msg("reply", { text: "Nice." })], known);
check(yours.length === 2 && yours[0].from === "human" && ids(yours[0]) === "f1,f2" && !yours[1].files.length, "your pictures sent alone share a message, and don't go in its reply");

const cmd = foldPics([msg("a", { file_id: "f1" }), msg("ctx", { text: "| Tokens |", command: "context" })], known);
check(cmd.length === 2 && ids(cmd[0]) === "f1" && !cmd[1].files.length, "a command's output doesn't take them");

const own = foldPics([msg("a", { file_id: "f1" }), msg("reply", { text: "Both.", files: [{ id: "f3", name: "notes.md", size: 10 }] })], known);
check(own.length === 1 && ids(own[0]) === "f3,f1", "a reply keeps its own files, with the pictures after them");

const guests = foldPics([msg("a", { file_id: "f1", guest: "g1" }), msg("reply", { text: "Mine.", guest: "g2" })], known);
check(guests.length === 2 && ids(guests[0]) === "f1" && !guests[1].files.length, "one guest's pictures don't go in another's reply");

const orig = msg("a", { file_id: "f1" });
const reply = msg("reply", { text: "Here." });
foldPics([orig, reply], known);
check(orig.file_id === "f1" && !orig.files.length && !reply.files.length, "the messages it's given aren't changed");

// The message that started a thread: its files named in its text, by where they're kept (namedFiles).
const ups = knownFiles({ id: "p" } as unknown as Thread, [file("u1", "shot.png", { from: "human", stored: "mx1-ab-shot.png" }), file("u2", "spec.pdf", { from: "human", stored: "mx2-cd-spec.pdf" })]);
const started = msg("s", { from: "human", text: "look at this\n\nAttached files:\n- shot.png: /Users/x/.agentbook/cli/files/mx1-ab-shot.png\n- spec.pdf: C:\\ab\\files\\mx2-cd-spec.pdf\n- other.png: /tmp/mx9-zz-other.png" });
check(ids({ ...started, files: namedFiles(started, ups) }) === "u1,u2", "the files a thread started with come from the names in its text, and only the thread's own");
check(namedFiles(msg("s2", { from: "human", text: "hi\n\nAttached files:\n- a.png: /x/mx1-ab-shot.png", files: [{ id: "u2", name: "spec.pdf", size: 1 }] }), ups).map((f) => f.id).join() === "u2", "a message with its own files keeps them");
check(!namedFiles(msg("s3", { text: "Attached files:\n- shot.png: /x/mx1-ab-shot.png" }), ups).length, "its agent's messages aren't read for them");
check(!namedFiles(msg("s4", { from: "human", text: "no files here" }), ups).length, "a message that names none has none");

// A card's latest messages.
const many = Array.from({ length: 15 }, (_, i) => file(`p${i}`, `shot-${i}.png`));
const kept = [...many, file("f3", "notes.md")] as unknown as FileRecord[];
const said = (...ms: Message[]) => ms;
const pic = (i: number) => msg(`pm${i}`, { file_id: `p${i}` });
const names = (list: { id: string }[]) => list.map((m) => m.id).join();
// The store's messages are the page's, with every field there.
const latest = (ms: Message[]) => latestSaid(ms as unknown as Parameters<typeof latestSaid>[0], kept);

const five = said(msg("h1", { from: "human", text: "go" }), pic(0), pic(1), pic(2), pic(3), pic(4), msg("r1", { text: "Done." }));
check(names(latest(five)) === names(five), "a reply's five pictures come with the last three messages, so its card shows them all");

const two = said(msg("h0", { from: "human", text: "a" }), msg("r0", { text: "b" }), msg("h1", { from: "human", text: "c" }), pic(0), pic(1), msg("r1", { text: "d" }));
check(names(latest(two)) === "r0,h1,pm0,pm1,r1", "the pictures don't count toward the three");

const before = said(pic(0), msg("r0", { text: "a" }), msg("h1", { from: "human", text: "b" }), msg("r1", { text: "c" }));
check(names(latest(before)) === "pm0,r0,h1,r1", "pictures before the oldest of the three come when that's the reply they go in");

const earlier = said(pic(0), msg("h1", { from: "human", text: "a" }), msg("r1", { text: "b" }), msg("h2", { from: "human", text: "c" }));
check(names(latest(earlier)) === "h1,r1,h2", "but not when the oldest is yours: they're an earlier turn's");

const flood = said(msg("h1", { from: "human", text: "go" }), ...Array.from({ length: 15 }, (_, i) => pic(i)), msg("r1", { text: "Done." }));
const capped = latest(flood);
check(capped.length === 13 && capped[0].id === "pm3" && capped.at(-1).id === "r1", "up to twelve pictures, the newest, as many as its latest pictures hold");

const notes = said(msg("h1", { from: "human", text: "go" }), msg("a", { file_id: "f3" }), pic(0), msg("r1", { text: "Done." }), msg("h2", { from: "human", text: "thanks" }));
check(names(latest(notes)) === "h1,a,pm0,r1,h2", "nor do other files: a reply's files come with it");

const five2 = [...Array.from({ length: 5 }, (_, i) => file(`d${i}`, `report-${i}.pdf`)), ...many.slice(0, 2)] as unknown as FileRecord[];
const sent = (...of: string[]) => of.map((f) => msg(`m-${f}`, { file_id: f })) as unknown as Parameters<typeof latestFiles>[1];
check(names(latestFiles(five2, sent("d4", "p0"))) === "d0,d1,d2,d4", "a card's latest files are the newest three, and any other its messages sent, but for pictures, which it has already");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
