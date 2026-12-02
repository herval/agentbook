#!/usr/bin/env node
// A thread's pictures on the messages they came with (web/components/thread/msg-pics.ts): pictures its agent sent
// one after another share one message; anything else between them, or a different sender, keeps them apart.
// Run: node test/msg-pics.ts

import { joinPics, knownFiles } from "../web/components/thread/msg-pics.ts";
import type { Message, Thread } from "../web/lib/types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}`);
  if (!cond) failures++;
};

const file = (id: string, name: string, more: object = {}) => ({ id, post: "p", from: "agent" as const, name, title: name, size: 10, draft: false, at: "2026-12-01T10:00:00Z", ...more });
const msg = (id: string, more: Partial<Message>): Message => ({ id, post: "p", from: "agent", via: "dash", text: "", file_id: null, files: [], at: `2026-12-01T10:00:0${id.length}Z`, ...more });
const thread = { id: "p", last_files: [file("f1", "a.png"), file("f2", "b.jpg"), file("f3", "notes.md")], last_pictures: [file("f4", "c.webp"), file("f5", "d.png", { draft: true })] } as unknown as Thread;
const known = knownFiles(thread, [file("f6", "e.gif")]);

check(known.size === 6 && known.get("f6")?.name === "e.gif" && known.get("f4")?.name === "c.webp", "a thread's files are known from its page's list and its card's latest files and pictures");

const run = joinPics([msg("you", { from: "human", text: "show me" }), msg("a", { file_id: "f1" }), msg("b", { file_id: "f2" }), msg("c", { file_id: "f4" }), msg("reply", { text: "Here they are." })], known);
check(run.length === 3 && run[1].id === "a" && run[1].file_id === null && run[1].files.map((f) => f.id).join() === "f1,f2,f4", "pictures its agent sent one after another share the first's message, in order");
check(run[0].text === "show me" && run[2].text === "Here they are.", "the messages around them stay as they were");

const apart = joinPics([msg("a", { file_id: "f1" }), msg("b", { file_id: "f3" }), msg("c", { file_id: "f2" })], known);
check(apart.length === 3, "a file that isn't a picture keeps the pictures on either side apart");

const draft = joinPics([msg("a", { file_id: "f1" }), msg("b", { file_id: "f5" })], known);
check(draft.length === 2, "a draft stays on its own, where its chip says it's a draft");

const unknown = joinPics([msg("a", { file_id: "f1" }), msg("b", { file_id: "nope" })], known);
check(unknown.length === 2, "a file that isn't loaded isn't taken for a picture");

const senders = joinPics([msg("a", { file_id: "f1" }), msg("b", { from: "human", file_id: "f2" })], known);
check(senders.length === 2, "your pictures and its agent's stay apart");

const said = joinPics([msg("a", { file_id: "f1" }), msg("b", { text: "and this", file_id: null, files: [{ id: "f2", name: "b.jpg", size: 10 }] })], known);
check(said.length === 2, "a message with words keeps its pictures to itself");

const attached = joinPics([msg("a", { from: "human", file_id: "f1" }), msg("b", { from: "human", files: [{ id: "f2", name: "b.jpg", size: 10 }] })], known);
check(attached.length === 1 && attached[0].files.length === 2, "pictures you sent alone, one after another, share a message too");

const orig = msg("a", { file_id: "f1" });
joinPics([orig, msg("b", { file_id: "f2" })], known);
check(orig.file_id === "f1" && orig.files.length === 0, "the messages it's given aren't changed");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
