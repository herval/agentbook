# One thread for each run of a pipeline

A clickable mock of what a run looks like once it has a thread of its own, and of a new editor. herval asked for both on
2026-12-28: a run started a thread for every step, a step could only take Claude or Codex, and nobody could pick an
effort level.

```sh
node mockups/pipeline-runs/build.mjs <out-dir>   # then open <out-dir>/index.html
```

The dark bar at the bottom is the mock's own: it jumps between the screens (`#feed`, `#run`, `#needs`, `#failed`, `#done`,
`#editor`, `#pipelines`), and **Play a run** goes through one from the start, about 5 seconds a step. The rest is the app's:
its stylesheets, theme, icons and birds.

- **The pipeline is a row of its agents.** The same row is on the feed card, on the run's thread and at the top of the
  editor: the step at work is lit, what ran is in ink, what's to come is grey, and a loop goes back over the top.
- **A run is one thread.** Its conversation is what each step handed over and what you decided. A step on the row opens
  that step's own thread, under the same row. Once the row is scrolled past, a small one stays at the top with Stop.
- **You run it from there:** Stop and Go on, Approve (with a note or without), Send back to any step that ran, Retry with
  another agent, and another agent, model or effort for a step that hasn't started.
- **Every agent of the machine** can do a step, with its own models, effort levels and access. A step with Full access has an open lock on the editor's row, and Run names the step before you start.
- **The editor** has the row on top and one step under it: what to do on the left, who does it on the right.

The pipelines, the runs and their results are sample data (`data.js`). The row is laid out by `layOut` in `mock.js`.
