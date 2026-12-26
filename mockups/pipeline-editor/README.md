# Editing a pipeline on its map

A clickable mock of an editor for Pipelines, on the map the page already has. herval picked this one on 2026-12-25 over
a free canvas like openbot.run's: steps place themselves, so it works on a phone too. The app has it now
([docs/pipelines.md](../../docs/pipelines.md), `web/components/pipelines/Editor.tsx`).

```sh
node mockups/pipeline-editor/build.mjs <out-dir>   # then open <out-dir>/index.html
```

The dark bar at the bottom is the mock's own: it jumps between the screens (`#list`, `#new`, `#flow`, `#edit`, `#start`,
`#run`). The rest is the app's: its stylesheets, theme, icons and birds, and the map drawn by its own
`web/components/pipelines/diagram.ts`, so an arrow bends here as it would there.

- **Edit** puts a + on every arrow. It offers a step or an approval; on Start's arrow, and on one of a step's several
  routes, it adds a step at once, because an approval belongs to the step before and holds for all of its routes.
- **The side panel** is where a step is typed: name, agent and model (the composer's own chip), instructions, inputs,
  output, and where it goes next. On a phone it's a page of its own, with Map to go back.
- **Start** takes a schedule (the routines' own picker) and the input each scheduled run gets.
- **Ask for a change**, last on the card: an agent changes the steps and says what it changed, with Undo.
- **Save** is one commit of the pipeline's files. A step with no instructions, or one nothing leads to, stops it.
- **New workflow** starts from a blank one or a ready-made one.

Everything in it maps to Open Factory Spec 0.2.0: an agent is a worker's `harness`, a schedule is an
`automations/<name>/automation.md` with a `schedule` trigger, an approval is a gate of the step before it.

The workflows, the run and its results are sample data, the commits are made up, and the box's answers are canned: it
knows a day and a time, "add an approval", "remove <step>", "<agent> do <step>", and adds a step for anything else.
