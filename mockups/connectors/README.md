# Connectors as one list, and Cloud Sandbox in Add machine (mock)

Built: `web/views/tasks/Connectors.tsx` and `web/components/machines/AddMachineDialog.tsx` (with `test/connectors-ui.ts`, which clicks through both). This is what was agreed on first.

- **Add machine** has a **Cloud Sandbox** section in place of one button: exe.dev and boat, always both, each saying whether it's connected. One that isn't has Connect, which asks for its key in a step of the same modal and goes on to a new machine there.
- **Connectors** is one list, a card to a row, where it was two columns. Connecting, changing and removing one, a new machine and a new image are modals, where they were forms inside the page.
- GitHub's workspaces (Off, Assigned or All, each) moved from its card into Edit: the card says how many are on.
- **Available connectors** is one list of rows, the kinds you don't have first.

`python3 build.py` puts the page together from `mock.css` and `mock.js`. Its names and repos are made up.

Built since, with fewer words than here: no "Its" in a label, no caption beside one, no explainer in a form. Linear is
only signed in with, and connecting an API one lists its APIs with switches.
