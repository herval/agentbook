# Typing together in one doc

Status: steps 1 and 2 are built (December 15, 2026); 3 and 4 aren't. Section 4 of design/artifact-primitives.md points here. "Today" below is how it was before, read in the code, and the rows marked *run* were also run, on a throwaway server or on the real store and `records.ts` in two processes.

## As built

| | Where | Tests |
|---|---|---|
| The merge | plugin/shared/notes-merge.ts | test/notes-merge.ts (`SEED`, `RUNS`) |
| A save, an agent's write, reading a version and putting it back | server/api/note-save.ts | test/note-save.ts |
| Versions by id, with what each machine's changes are in them | `addVersion` in plugin/shared/notes.ts | test/note-save.ts, test/notes-hubs.ts |
| The page: saving as you type, folding in what others changed | `noteTake`, `noteFold`, `noteSave` in web/components/notes/editor.tsx; Versions.tsx | test/typing-ui.ts |
| Between hubs | plugin/shared/notes-hubs.ts, `takeNote` in server/records.ts | test/notes-hubs.ts (`SEED`, `RUNS`), test/records-kinds.ts, test/hubs.ts |

Where it went another way than the plan below:

- **The same words, both typed by people**: what was there stays, and the page that typed the other goes on from what it sent until its own typing stops, so the suggestion beside it follows what's typed rather than piling up.
- **What a suggestion can't say** (a table's cell, code) isn't a comment. The text as its writer had it is kept as a version that was never the doc's (`aside`), and the paragraph's mark opens it.
- **Which version has what** is a count per machine (`clock`), not the names of its parents: with a sitting's versions replaced as it goes on, parents would be gone.
- **Two hubs agree on a merge** because nothing in it depends on which one does it: the order of the two sides comes from who wrote each and when, and the new version's id from what it says. In 2,000 random runs of three hubs, some with one on older code, all ended on the same doc and went quiet.
- **An older hub** takes the later copy whole, so a change on it that's earlier than another hub's, and reaches nobody before it hears of that one, is only in its versions.
- A joined pair of paragraphs, which the prototype doubled, is paired as one.
- **The editor is the one of `@open-relics/react`** since (web/components/notes/DocEdit.tsx). What came in is handed to it as the whole text, and it draws only the blocks that say something else, with the cursor on its words: so step 3's "draws only the blocks that changed" is there.

**The proposal was:** build steps 1 and 2 (merge instead of refuse or overwrite, then the same between hubs) and stop there. Docs lose words today, mostly between a person and an agent or between one person's two machines, and those two steps end that. Live cursors (steps 3 and 4) wait for a second person who is often in the same doc.

## Today

| Who meets | What happens | Where |
|---|---|---|
| Two people, different paragraphs | The second save is refused (409). Their page then takes the server's text, and what they typed since their last save is gone. *Run* | server/api/notes.ts:240, web/components/notes/editor.tsx:156 |
| Two people, one still typing | Saves within 5 minutes are one version with one number, so a save based on an earlier part of it passes the check and takes out the rest. *Run* | plugin/shared/notes.ts:103, server/api/notes.ts:241 |
| A person types while an agent writes the doc it made | A save waits for a pause of 0.9 seconds, and each key starts the wait again. A sentence of 21 words typed at four a second was lost, with no copy anywhere. *Run* | editor.tsx:131-137, 156-158 |
| An agent writes after a person changed the doc | The agent's whole text goes over the person's. There's no check: `ab_note_write` has nowhere to say what it read. *Run* | server/api/notes.ts:518 |
| One person, two windows | The later save wins. Within 5 minutes the first one isn't kept as a version either. *Run* | server/api/notes.ts:240, plugin/shared/notes.ts:104 |
| Two hubs that were apart | The record changed last wins whole. A comment resolved on one hub, a moment after new text was written on the other, put the old text back and took out a comment made there. *Run* | server/records.ts:402, plugin/shared/store.ts:132 |

Three more facts shape the plan.

- **An overwritten version can't be read back.** Versions are kept (300 a doc), but no route gives one's text: `noteFor` takes it out (server/api/notes.ts:160). Pages have both (server/api/pages.ts:173 and 309).
- **A contact on another agentbook never types in a doc.** Through your contacts connection they comment and suggest, nothing more (server/api/people-spaces.ts:477). So two people typing means two accounts on one server.
- **Comments and suggestions find their place by counting.** A comment is the nth place its words are (editor.tsx:986-993), and a suggestion the first place (plugin/shared/notes.ts:91). With "TBD" written again above it, a suggestion for the cost went into the date. *Run*

### Who really collides

There's no rate to measure yet. The code says more: the agent that made a doc writes it whole, and a routine can do so on a schedule, so every doc an agent keeps is one where a person's change can be overwritten. Person against person needs a second account here. Person against agent, and one person on two hubs, need only one person.

## What must stay true

1. Markdown is what's stored, and what agents read and write.
2. Comments and suggestions stay on their words.
3. Each version is a text somebody could have meant, with who made it, and it can be opened.
4. Hubs that were apart end with the same doc.
5. Who can only view or comment can't change the text, whatever they send. Today that's one check before anything is read of the request (`noteOr404(…, "edit")`, server/api/notes.ts:237), and a merge goes after it.

## Would merging by block hold?

Yes, with one change to the idea. "Merge when they're in different blocks", done the usual way (diff3 over the list of blocks), counts two changes side by side as one, because no unchanged block stands between them. Two list items in a row, or two paragraphs in a row, clash. It has to pair each block with what it became first, then merge pair by pair.

The prototype is 124 lines with no dependency, over `parseBlocks` and `joinBlocks`. It was run on 16 cases with a known right answer (the rest of the cases have two fair answers), and on random pairs of changes to the repo's own design and docs files (10,000 in the last run; earlier runs found two faults, under Tested).

| Two changes | Usual diff3 merges | Paired blocks merge |
|---|---|---|
| The 16 written cases | 2 right | 14 right |
| In blocks further apart | 98.3% | 100% |
| In blocks next to each other | 12.3% | 100% |
| In one paragraph, anywhere in it | 4.8% | 98.0%, the rest kept beside |
| In one paragraph, one at each end | 0% | 100% |

In the last version no run lost a word or doubled one. A 200 KB doc merges in about 12 ms.

**The rules.**

| Both changed | What the doc gets |
|---|---|
| Different blocks, or different words of one | Both |
| The same words | What's there stays. The other becomes a suggestion by whoever wrote it, beside it, to accept or reject. A person's words always stay over an agent's |
| One took it out, the other changed it | The changed one stays |
| One moved it, the other changed it | Moved and changed |
| Each added something in the same place | Both, one after the other |

So two people in the same paragraph are fine unless they're at the same words, and then neither loses anything: one is in the doc and one is a suggestion. Suggestions, their marks and their buttons exist already.

**What it gets wrong.**

- One joins two paragraphs while the other changes the second: the second is there twice.
- One adds a table's column while the other changes a cell: kept beside. A table can't be shown as a suggestion, so this one is a comment that opens the version.
- Two bolds that overlap come out as bold in the wrong places.
- Two changes to one sentence can each be right and make a wrong sentence together. The page should mark a paragraph that was merged until someone looks at it.
- A merge has to start from tidied markdown: 17 of 36 repo docs change the first time our editor saves them (`- ` marks, joined lines), and none the second time.

## Real typing together

Three ways, by what they cost. Sizes are esbuild's, minified and gzipped. The page is 664 KB now.

| | Yjs under our editor | ProseMirror or Tiptap with Yjs | Steps ordered by the server |
|---|---|---|---|
| Added to the page | 27 KB, with cursors | 116 KB; 163 with markdown. Tiptap 186, Lexical 229 | 82 KB (ProseMirror with its collab module) |
| The editor (2,349 lines) | Stays. Saving, taking, undo and drawing change | Replaced, with a node and two markdown rules for each of our 20 kinds of block | Replaced, the same |
| Markdown | Made from the blocks at each change | Theirs loses ours: see below | The same |
| Comments and suggestions | Can hold on to a place that moves with the text | The same, ours rebuilt as marks | Places mapped through each step |
| Versions | Markdown, as now | Markdown | Markdown |
| An agent's whole write | Its differences, word by word. Tested, works | Markdown into their tree, then its differences | The same |
| Hubs that were apart | Converge by themselves | Converge | Don't: each hub is its own order, so step 2's merge is needed anyway |
| Hubs on older code | Change the text without the Yjs state, so each such change is read back in as differences | The same | The same |
| What gets worse | A second thing stored beside the markdown, as big as the doc. The same word changed twice becomes both, "TuesdayFriday", and nobody is told | All of that, and the blocks, menus and tests are written again | Nothing works while the server is away |

- **The blocks must be the shared structure, not the markdown.** Yjs over plain markdown converges and still breaks it: two people ticking one to-do gave `- [xx]`, and two making a line a heading gave `# ## Costs`. So: a list of blocks, each with its kind as a value and its words as a `Y.Text`.
- **A doc must be put into Yjs once.** Two hubs that each did it ended with the doc twice. Done the same way on both (one fixed client id), it joined well.
- **Weight.** 19 KB of markdown typed a letter at a time is 19 KB of Yjs state, and 25 KB after 200 more changes. The record travels whole between hubs, so it would more than double, once the state is written as text.
- **Markdown of other editors.** prosemirror-markdown, as it comes, gave back 20 of 36 repo docs unchanged, and none of their 31 tables. Tiptap's starter kit, which has no tables unless they're added, gave back 12 of 36. Its markdown is in beta, and its docs say comments aren't supported and a table's cell holds one thing only.
- **Versions now:** Yjs 13.6.33 (September 2026), MIT. Version 14 is a release candidate under another name (`@y/y`). ProseMirror, Tiptap and Lexical are MIT too.

If it's ever built, it's the first column. It leaves the stored markdown, the blocks and the agents' tools as they are, and it can load only with a doc, as KaTeX does.

## Steps

Sizes are lines of changes already in the repo. They're estimates, not counts.

### 1. Merge instead of refuse or overwrite

**Gives:** nothing typed is lost to an agent, another person or another window, and any version can be opened and put back.

- plugin/shared/notes-merge.ts (new): the merge, used by the server and the page.
- plugin/shared/notes.ts: a save names the version it started from by its id, which differs within a sitting, not its number. A version somebody started from isn't replaced by the next one in the sitting. A suggestion keeps which place its words are, and moves with the text.
- server/api/notes.ts: the write route merges where it refused. When it no longer has the version a save names, it asks the page for that text. An agent's write starts from what its thread last read or wrote, which the server notes as it answers `ab_note_read` (`noteRead`, line 207), so no agent has to say anything and older agentbook-clis gain too. Title and emoji: whoever changed it, since a save sends both each time (editor.tsx:145). New: read a version, and put it back.
- web/components/notes/editor.tsx: saves at least every 3 seconds while you type. The reply's text is folded into what you typed since, with the cursor kept in its block. Head.tsx: the versions, to open.
- plugin/cli/tools/note-write.ts: its answer says when the doc had changed, and what was kept beside.

**Tests:** test/notes-merge.ts with the case table and the random runs; test/notes.ts for each row of "Today", and that a reader and a commenter are refused before any merge; a page test that types through an agent's write.
**Risks:** the cursor jumping when a block is drawn again, and input methods that compose a letter over several keys (wait until they finish). A merge nobody notices: the mark on a merged paragraph.
**Size:** about that of 61dfc79, thread marks between hubs (446 lines), or somewhat over.

The server counts merges by who met whom and whether it was the same paragraph. That is the number steps 3 and 4 wait for.

### 2. The same between hubs

**Gives:** changes made on two hubs apart both stay, and resolving a comment never touches the text.

- plugin/shared/notes.ts: `mergeNote`, as `mergeTalk` does for your own threads (plugin/shared/talks.ts:72). Comments and suggestions by id, files together, the text by step 1's merge from the latest version both hubs have. The two sides go in an order both hubs agree on.
- plugin/shared/types/notes.ts: a version names the one or two it came from. server/records.ts, plugin/shared/store.ts: notes go through the merge. Only 20 versions travel (`RECENT_ROWS`, records.ts:63): when none is shared, the later text wins as now, and the other becomes a version that can be opened.

In a simulation, two, three and four hubs that all changed one doc apart and sent at once ended on one text in all 900 runs, after 2 to 4 rounds on average. Every addition was in it or kept beside it.

**Tests:** test/records-kinds.ts with two stores, and a hub on older code, which takes a merged doc as any later one.
**Risks:** two hubs answering each other for ever, if the merge isn't the same on both. The version's id is made from its parents and its text, so the same merge is the same version.
**Size:** smaller than step 1.

### 3. Who has it open, and paragraphs that come in as they're typed

**Gives:** faces in the doc's head and beside the paragraph each is in, agents that are working on it included, and others' paragraphs changing while you type in yours, about a second behind.

- server/live.ts: a page says which doc and block it shows, as it does for a thread (`watchThread`, line 313), and the others on it hear so. Only people who see the doc are told.
- editor.tsx: draws only the blocks that changed. Today it draws all but the figures again (`drawBlocks`, line 377).
- A comment's nth place moves with the text, as a suggestion's does in step 1.

**Tests:** two people in two browsers in test/docs-ui.ts; a reader is seen and sends nothing.
**Size:** about that of 845c68e, presets on every hub (611 lines).

### 4. The same paragraph, letter by letter

Yjs under our editor, as above. It's larger than the doc's new blocks, which are 1,468 added lines over ten files today, because saving, undo, drawing, hubs and roles all change at once. The server must try each change on a copy and check the sender's role before it keeps it, since nobody can read one by eye.

## Where to stop

After step 2. It ends every loss found here, and all of them can happen to one person with agents and two hubs. Step 3 is worth building once a second person on this agentbook is often in the same doc. Step 4 is worth it only if step 1's count shows people meeting in the same words often, which a suggestion beside them already handles.

Typing with a contact on another agentbook is a different piece of work. They'd first need to be allowed to write at all, through your contacts connection, and their copy of a doc is a plainer markdown than ours (`plainMd`, people-spaces.ts:344).

Step 1 changes the same routes as the sharing roles (server/core/may.ts), so it's built on top of them.

## Tested

- **Today's table**: a throwaway server and headless Chrome from the test harness, with two people and an agent.
- **The merge**: the first version doubled a paragraph when one person split it and the other changed it. A rule for that fixed it and lost words when the paragraph had also moved, which the random runs caught. The last version does neither. Each random run was one change by each person, so an agent's full rewrite is tested by one written case, and a long session by none. The hubs' runs added words and paragraphs, and took none out.
- **Yjs**: in Node, over markdown. Not tried: Yjs with our editor, or cursors in a browser.
- **Not measured**: how many lines each step takes, and how it feels with an input method or on a phone.

Sources: [ProseMirror's guide](https://prosemirror.net/docs/guide/) (a central authority orders the changes), [Yjs](https://github.com/yjs/yjs), [Tiptap's markdown and its limits](https://tiptap.dev/docs/editor/markdown), and npm for versions, dates and licences.
