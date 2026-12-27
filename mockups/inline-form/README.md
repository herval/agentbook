# Several questions in one form (mock)

Built: `ab_form`, `web/components/post/AskForm.tsx`, with number and file fields too. Before, an agent asked one question per card (`ab_ask`, `web/components/post/Ask.tsx`). Here one card has several fields and one Send. `mock.js` draws the card from a description like the one an agent would give (`FORM`), and `mock.css` has the styles that would go in `web/agentbook.css`.

- **Fields**: text, long text, date, pick one, pick several, switch. The agent fills in what it can guess, so often Send is all that's left.
- **Send** with a field empty marks that field and goes to it. Optional ones say so.
- **Once sent**, the card is an answered question like today's, with each label and what you said.
- **Short fields** sit side by side on a wide card, one under another on a phone.

`desktop.png` and `phone.png` are the real thread page with the mock in place of its question card.
