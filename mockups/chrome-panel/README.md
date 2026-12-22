# Chrome's side panel (mock)

The extension's panel (`extension/panel.tsx`) with a thread selector, a drawing and the app's own composer. Built as drawn, but for the frame picker, which the panel shows beside “Choose an element” while you point.

`node mockups/chrome-panel/build.mjs` rebuilds `index.html`; `node mockups/chrome-panel/build.mjs out.html` writes one file that opens on its own. `?view=threads`, `project` or `thread` opens on a screen, and `?shot` leaves only the panel.

- **Thread selector**, at the top, in place of the history and the wordmark: New thread, then your threads under Needs you, Working and Earlier, with a box to find one. Picking one brings it into the panel, on the page you're looking at. With a thread open, Open in agentbook and New thread sit beside it. Chrome's own X closes the panel, and the mascot opens Account.
- **The drawing**, where the site's name and the three suggestions were: the loading page's pen line, pulled out of a page by a bird. Drawn once as the panel opens, still with reduced motion.
- **The composer**, as on the Feed: preset, agent, model, effort, mode, workspace, branch and where it goes. Its settings wrap instead of scrolling. In the box, Point to page, Screenshot and Attach files. Pull from the cloud and Share are left out: Chrome works only with a private thread on your own machine. **Browser** is what the agent may do in the window's tabs (Auto, Manual, Unattended). In a thread, the workspace, branch and place are settled, so those chips go.
