#!/usr/bin/env node
// Who a box's @s address (namesIn, plugin/shared/mentions.ts), out of the names it lists: agents' and threads', with
// spaces, one the start of another. "@Claude Acme, take it from here" once went to the thread's own Claude.
// Run: node test/names-in.ts

import { addressedIn, mentionedIn, mentionsAsTokens, namesIn } from "../plugin/shared/mentions.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

const names = ["Claude", "Claude Acme", "Claude (new)", "Codex", "petrel 2", "petrel 22", "Claude Desktop"];
check(same(namesIn("@Claude Acme let's take it from here. How's the data mapping going?", names), ["claude acme"]), "a name with a space is that agent, not the one its first word names");
check(same(namesIn("@Claude what do you think?", names), ["claude"]), "the shorter name still stands alone");
check(same(namesIn("@Claude (new) have a look", names), ["claude (new)"]), "the menu's new one of the thread's own agent brings one in");
check(same(namesIn("@petrel 22 and @petrel 2, compare notes", names), ["petrel 22", "petrel 2"]), "a thread's label, numbers and all, each @ once");
check(same(namesIn("ask @codex, then (@CLAUDE ACME) and @codex again", names), ["codex", "claude acme"]), "case doesn't count, a bracket can come before, and a name repeated is one");
check(same(namesIn("@Claude, @Claude's turn", names), ["claude"]), "punctuation after a name ends it");
check(same(namesIn("@Claudette and @Claude-code and @Codexes", names), []), "a longer word isn't a name it starts");
check(same(namesIn("mail ada@example.com or @someone", names), []), "an @ inside a word, or one naming nobody, addresses no one");
check(same(namesIn("", names), []) && same(namesIn(null, names), []) && same(namesIn("@Claude", []), []), "nothing to read, or no names, is nobody");

// Who a message is to: the @names it starts with. An @ further on only mentions one ("ask @Codex what it thinks"
// once brought Codex in as a guest, in a thread of its own).
const to = (t: string) => addressedIn(t, names).names;
check(same(to("@Codex do it"), ["codex"]) && same(mentionedIn("@Codex do it", names), []), "an @ that starts a message is who it's to");
check(same(to("ask @Codex what it thinks"), []) && same(mentionedIn("ask @Codex what it thinks", names), ["codex"]), "an @ mid-sentence mentions, and addresses no one");
check(same(to("@petrel 22 and @petrel 2, compare notes"), ["petrel 22", "petrel 2"]), "names apart by spaces, commas or and are all who it's to");
check(same(to("@Claude Acme, @Codex: go, and ask @codex again"), ["claude acme", "codex"]) && same(mentionedIn("@Claude Acme: go, then ask @Codex", names), ["codex"]), "after the first word that isn't a name, an @ only mentions");
check(same(to("hey @Codex"), []) && same(to("@someone @Codex do it"), []) && same(to("@agent:codex @Codex hi"), []), "a word, an unknown @ or a context token first: the message isn't to anyone it names");
check(addressedIn("@Codex and ", names).start === 11 && addressedIn("", names).start === 0 && addressedIn("ask ", names).start === 0, "an @ typed after only names is one more address; after words, a mention");
// By its id: two of your machines can each have a "Claude", so the box writes the one picked as "@agent:<id>". Read as
// only context at the start too, it sent the message to the thread's own agent, and started nothing.
const ids = (t: string) => addressedIn(t, names, (id) => id === "brick-3~claude" || id === "codex");
check(same(ids("@agent:brick-3~claude So I want the video").names, ["agent:brick-3~claude"]) && ids("@agent:codex ").start === 13, "an agent's id at the start is who it's to, where the box can bring that agent in");
check(same(ids("@agent:codex and @Claude Acme, compare").names, ["agent:codex", "claude acme"]) && same(mentionedIn("@agent:codex @Codex, ask @Claude", names, (id) => id === "codex"), ["claude"]), "ids and names go together");
check(same(ids("ask @agent:codex").names, []) && same(ids("@agent:codexes hi").names, []) && same(ids("@agent:hermes hi").names, []), "further on, or for an agent the box can't bring in, an id is context");
const tok = (t: string) => mentionsAsTokens(t, names, (n) => (n === "codex" ? "@agent:codex" : null));
check(tok("@Codex, ask @CODEX and @Claude.") === "@Codex, ask @agent:codex and @Claude.", "a mention goes as its token, what it's to as written, and one with no token stays");
check(tok("ask @Codexes") === "ask @Codexes" && tok("") === "", "a longer word isn't a mention");

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
