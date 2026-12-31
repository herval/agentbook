# Comment on anything (mock)

Select words in a file or a reply, or press Comment on a page, a chart or a picture, and what you write goes to the agent with what it's on quoted above it. `node mockups/comment-anything/build.mjs <dir>` writes a folder that stands alone, with the app's own styles. `?at=file|reply|page|chart|picture` opens it on a screen. The bar at the top is the mock's, not the app's. The shop and its spec are made up.

Built so far: **words**, in files and replies (`web/components/thread/WordComments.tsx`, `web/lib/word-comments.ts`, with `test/word-comments-ui.ts`). Pages, charts and areas of a picture aren't.

Today the viewer takes numbered comments on a picture (`viewer-marks.tsx`), a diff takes one on a line (`diff-view.tsx`), and a doc has Comment over a selection (`notes/Pop.tsx`). This is those three as one thing, for everything an agent hands over.

- **Words** (a file in the viewer, an agent's reply): selecting some shows **Comment** over them, or ⌘⇧M. On a phone the button is at the foot of the screen, since iOS puts its own menu over a selection. A drag that ends inside a word takes the whole word.
- **A page**: **Comment** in the viewer's header. While it's on, the part under the pointer is outlined and a click comments on it; a drag with a mouse comments on an area. The page's own buttons work again once it's off.
- **A chart**: **Comment** beside its title, right in the reply. A click takes the nearest point.
- **A picture**: the same button, on from the start, as today. A click takes a spot, a drag an area.
- **The box**: Enter or Add keeps the comment, ⌘Enter sends it and the rest at once. The caret then goes to Send, so Enter twice sends a single comment. Esc or X closes the box; one with nothing written goes.
- **Comments gather for the whole thread**, numbered, over everything you comment on. In the viewer they're along the foot with "Send 2 comments"; close the viewer and they're over the reply box, to send with a few words of your own.
- **The message** quotes each one: the words, a crop of the page or picture with the part outlined, or the chart's point. Pressing a quote opens the file there and lights the place up.

## What the agent gets

Text, as with marks and diff comments today (`web/lib/said.ts`), so any agent can read it:

```
Comments on “Saved carts, v2” (docs/saved-carts.md), each under the words it's on:

1. > After that the line goes, and the shopper isn't told.
   Tell them. One line on the cart page the day before is enough.

Comments on “Cart page” (mock/cart.html), each on a part of the page (pictures attached):

2. “Go to checkout” (button.go), cart-page-2.png
   Too loud next to the yellow note. Try the dark green.

Comments on the chart “Carts left behind, by day”:

3. Phone, Sat: 640
   Is this one weekend or every weekend?
```

## To settle when building

- Pages run in a sandboxed frame, so agentbook has to put a small script in the frame that says which part is under the pointer and what it's called, and takes the crop.
- When the agent writes a new version of a file, comments not sent yet stay on their words by the quote, as in docs. Words that are gone leave the comment with its quote and no place.
- Diffs and docs keep their own comments. A diff's could gather with these.
