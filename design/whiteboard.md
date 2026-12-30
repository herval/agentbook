# A Whiteboard type

Status: steps 1 to 4 are built (December 18, 2026); 5, at the end, isn't.

A whiteboard is shapes, text, sections, tables, pictures, pen lines and sticky notes on pages without edges, joined by arrows. claude.ai has one, and Open Artifacts (open-artifacts.ai, Apache-2.0) has one that keeps a board the same way. agentbook's keeps it that way too.

## The format

An app whose rows are a board (plugin/shared/board.ts):

- `board/meta`: `{ v, title, order }`, the order being the elements' ids back to front. The same is its `board.json`, a file of the artifact and the marker of its type, written again with each version.
- `board/pages`: `{ v, pages: { p1: { name, at, parent?, gone? } } }`. With none there's one page, p1.
- `elements/<id>`: one element. `type` is shape, note, text, container (people call it a section), arrow, table, image or stroke (a pen line). Others (sticker, html, timer, link) are kept as they came.

**Why take theirs.** Their two products agree on the fields and the limits (3,000 elements, 3.5 MB), Claude already writes it well, and a board comes in with nothing changed: its rows are copied, and what this version can't draw is still there for the next one. Where names differ (`by: "claude"`, `by: "agent"`) both are read.

**Why not their code.** Open Artifacts' arrows need a WebAssembly module and their editor is some 83,000 lines with a framework of its own. Ours is plain TypeScript in the frame, as a Sheet's grid is, and shares that one's live rows and menus.

Two ways of reading an element: `elementFrom` draws anything, filling in what it lacks and bringing in what's out of bounds, so a board from elsewhere always opens. `problemWith` refuses what a person or an agent here writes wrong, with why. An element that came wrong can still be changed, copied, and put back by an undo.

## Edits

A page sends edits (`applyBoard`): put an element, set some of its fields, remove it, bring it to the front or the back. A field is taken out with `{ "__delete__": true }`. Objects go into objects, so two people can type in two cells of one table. All of a list is made, or none of it, and each gives back what undoes it. Undo is each person's own.

An element somebody takes off while you move it stays off. Ids made by hand end in letters of their own (`e12.k3fa`), so two people who each add one at once don't make the same.

Agents use `ab_artifact_data`, which checks each element. They can't write a locked one, or add a sticky note: those are people's, so a board says whose idea is whose. What they add is marked `by: "agent"`.

## Pictures and pen lines

**A picture's bytes are a file, not part of its row.** Its row says `src: "/_blob/<id>"`, as both of theirs do. Two things hold the bytes:

- The board's assets (the table apps have for uploads), from the moment somebody gives it one, so everyone looking sees it at once.
- The files of each version whose elements name it (`_blob/<id>.png`), put there as the version is kept. So an old version, a contact's copy, your other machines and a download have it with nothing added to any of them.

An id is the first half of the file's sha256, so one given twice is kept once. One that came from claude.ai or Open Artifacts keeps the id it had. One taken off the board stays an asset, for an undo, until the board is full. An agent names a file where it works, and the row that's kept has the id.

A picture fills its box. `crop` (how close, and which part) is drawn where a board came with one, and a side handle cuts one made here. A small one may be in the row itself, as a data URL: theirs keep drawings that way, whose lines take the board's ink in the dark.

**A pen line** is its points from its first one, a color and a thickness. The shake of a hand is taken out as it's kept, and it's drawn smooth through the middle of each leg. Their brushes (pencil, marker, watercolor) are drawn plain, and a highlighter see-through, which goes along with what it was drawn on (`on`). A line is pressed on where it's drawn, not in its box, and no arrow goes round it.

## The page (web/board/)

The editor is Open Relics' (`@open-relics/react/editor/standalone/whiteboard`), opened in a frame of ours, so a whiteboard here and one in anything else that uses the package are drawn and changed by the same code. It draws, and has the tools, the typing, the undo and the arrows' ways. What's ours is what it can't know:

- **The rows** (web/frame/rows.ts): asked for as they change, and changed by edits the server may refuse, which the editor then takes back.
- **What the format says another way than these rows do** (web/board/rows.ts): the order of an element nobody ordered, the size of a shape's words and of a picture that don't say, and the turns of an arrow, which are places on the board there and are counted from what it joins here. What's shown is the same in both.
- **Its colors** in the light, and the controls in each edition's (web/board/board.css, web/themes/editor.css).

What's set out for a page (the package's `layout`: boxes, lines of words, a table's columns, arrows' paths) is what's drawn and checked, so what `ab_artifact_check` says is what a person sees.

**Arrows** are kept as the two things they join. Their path is worked out each time: the shortest way with the fewest turns over the lines that run beside everything near, round the shapes in between, clear of their edges. An arrow doesn't leave by a side another one comes in at, when there's another way. `bends`, `bow`, `fromSide` and `toSide` are followed where an element has them.

**The tools are along the top**, since the frame can be taller than what's in view under the page's head.

## What a look says (web/board/check.ts)

Words that don't fit, elements that overlap or hide one another, one that's only partly in a section, arrows that go nowhere or through something, labels over something, pictures their box cuts off or whose file isn't there. Each line names the element and what would fix it. Something put on a larger shape is meant, and isn't said.

## Not built

5. **Comments on one element**, and a board saved as a PNG or as Open Artifacts' folder.

And, until someone asks: adding, renaming and moving pages by hand (agents can), embeds, stickers and votes, timers, textured brushes, a highlighter and an eraser here, cropping by hand, screen sketches, other people's pointers, aligning and spacing several at once.
