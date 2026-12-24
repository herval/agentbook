// The demo's threads (test/demo.ts), shortened. `min`: minutes since the last news. Three have a whole conversation:
// avocet (done its work, 23 files changed), finch (working, with a pull request) and osprey (asking to run a command).
const WORKSPACES = [
  { id: "dashy", name: "dashy" },
  { id: "platform", name: "platform" },
  { id: "", name: "No workspace" },
];

const THREADS = [
  { id: "quail", ws: "dashy", title: "Add an embed widget to dashy", state: "needs", ask: "Use v2 of “Numbers” on Reliability: platform?", branch: "main", min: 1 },
  { id: "petrel", ws: "dashy", title: "List widgets as bullet lists", state: "idle", branch: "main", files: 1, min: 1 },
  { id: "barbet", ws: "dashy", title: "Let a thread ping another you named", state: "idle", branch: "fix-flaky-smoke", min: 2 },
  { id: "kite", ws: "dashy", title: "Quieter composer options", state: "idle", branch: "worktree-composer-options", min: 2 },
  { id: "avocet", ws: "dashy", title: "Embeds that look right on phones", state: "idle", branch: "embed-phones", files: 23, add: 41, del: 20, min: 1, unread: true },
  { id: "swift", ws: "dashy", title: "The smoke test waits for the server", state: "done", branch: "fix-flaky-smoke", min: 2 },
  { id: "osprey", ws: "platform", title: "Move the SIEM log sinks to Datadog", state: "needs", ask: "Allow Bash?", branch: "siem-datadog", files: 2, add: 18, del: 11, min: 1 },
  { id: "dunlin", ws: "platform", title: "What's in the Ledgerly renewal", state: "needs", ask: "3 clauses of 41 matter; one means deciding by Sep 1", min: 1 },
  { id: "curlew", ws: "platform", title: "What to watch on checkout", state: "needs", ask: "4 setups, none needs the others. Pick the ones you want", min: 2 },
  { id: "finch", ws: "platform", title: "Cut dead tests from core-api", state: "live", branch: "daring-swan", pr: { n: 16613, state: "open" }, min: 0, pinned: true },
  { id: "egret", ws: "platform", title: "Why is the orders page slow?", state: "live", branch: "main", min: 1 },
  { id: "plover", ws: "platform", title: "Which service had the worst p95 this week?", state: "idle", branch: "prod", min: 1 },
  { id: "sandpiper", ws: "platform", title: "Checkout p95 back to 310 ms", state: "done", branch: "fix-cart-tax-batch", files: 1, pr: { n: 16598, state: "merged" }, min: 1 },
  { id: "heron", ws: "", title: "Build the menubar popover", state: "needs", ask: "Which menubar icon for tinyshop?", min: 1 },
  { id: "wren", ws: "", title: "Deleted 9 unused BigQuery datasets", state: "needs", ask: "Open a pull request that drops the pattern?", min: 0 },
  { id: "pipit", ws: "", title: "The bomber short: voice, title and cover", state: "needs", ask: "YouTube Studio wants a sign-in code only your phone gets", min: 1 },
  { id: "shelduck", ws: "", title: "Fix the login bug", state: "live", agent: "Codex", min: 1 },
  { id: "lark", ws: "", title: "Dinner on Friday, and the Tokyo fare", state: "idle", min: 1 },
  { id: "shrike", ws: "", title: "How a refund reaches the ledger", state: "idle", min: 1 },
];

// A conversation: [kind, ...]. you/agent: text, minutes ago. steps: a fold of steps. diff: an edit shown in place.
// choice: options the agent gave. chart, flow: what the agent drew. ask: a permission waiting on you. live: the step
// running now. changes: the turn's changes.
const CONVOS = {
  avocet: [
    ["you", "embeds look off on phones and some sites are just a blank box. make them look right, and tell me which sites we can't embed", 41],
    ["steps", [
      ["read", "plugin/ui/embed.css"], ["read", "plugin/ui/app.js"], ["run", "Take screenshots of the board with headless Chrome"],
      ["web", "x.com"], ["web", "github.com"], ["web", "grafana.acme.dev"], ["search", "“iframe”", "9 results"],
    ], 40],
    ["agent", "Two things are wrong. On a phone the embed keeps the desktop height, so the bottom is cut off; and x.com and github.com refuse to be framed at all (`X-Frame-Options`, `frame-ancestors`), so they're a blank box.", 38],
    ["choice", "Three ways to place an embed. I'd go with full width: an embed is the one card that needs room. In the grid, a phone shows a postage stamp.", ["Full width", "In the grid", "Beside the chart"], "Full width", 38],
    ["you", "Go with Full width", 30],
    ["steps", [
      ["edit", "plugin/ui/embed.css", "+5 −1"], ["edit", "plugin/server/server.mjs", "+7 −2"], ["write", "test/embed.test.mjs", "+6"],
      ["test", "npm test", "14 passed"], ["edit", "plugin/server/server.mjs", "+2 −1"], ["test", "npm test", "14 passed"],
      ["run", "Take screenshots of three layouts with headless Chrome"], ["edit", "plugin/ui/app.js", "+3 −3"], ["test", "npm test", "15 passed"],
    ], 29],
    ["diff", "plugin/ui/embed.css", 12, [
      [" ", ".embed {"], ["-", "  height: 480px;"], ["+", "  width: 100%;"], ["+", "  aspect-ratio: 16 / 10;"], [" ", "  border: 0;"], [" ", "}"],
      ["+", "@media (max-width: 600px) {"], ["+", "  .embed { aspect-ratio: 3 / 4; }"], ["+", "}"],
    ], 27],
    ["agent", "Done: embeds fit a phone now, and the sites that won't be framed show as a link card: x.com, github.com and accounts.google.com.", 22],
    ["chart", "Board load, p95 (s)", 21],
    ["agent", "The board loads faster too: a blank frame that never loaded held the paint back.", 21],
    ["you", "nice. also draw how an embed gets from the agent to the board", 12],
    ["steps", [
      ["read", "plugin/server/server.mjs"], ["search", "“sandbox”", "4 results"], ["write", "docs/embeds.md", "+13"], ["edit", "README.md", "+2"],
      ["edit", "test/embed.test.mjs", "+1 −1"], ["edit", "16 files in plugin/ui/widgets", "+16 −16"],
    ], 11],
    ["agent", "Here's the path. The server never fetches the embedded page: the board's frame does, in a sandbox, so a page can't reach the board. Sites on the refuse list skip the frame and get the link card.", 8],
    ["flow", 8],
    ["changes", 8],
  ],
  finch: [
    ["you", "the core-api suite takes 40 minutes. find the dead tests and cut them, a pull request per area", 52],
    ["steps", [
      ["agent", "Subagent: Review the pricing tests", "done"], ["search", "“def test_”", "8,412 results"], ["run", "coverage run -m pytest core-api", "253k lines"],
      ["read", "core-api/tests/fixtures/pricing.py"],
    ], 50],
    ["agent", "About 20k of the suite's 253k lines can go now, and 8k more can collapse into parametrized tests. Three pull requests: dead code, pricing, then fixtures.", 44],
    ["steps", [["edit", "41 files in core-api/tests", "+12 −4,213"], ["test", "pytest core-api -q", "1,902 passed"], ["run", "git push origin daring-swan"], ["pr", "Open pull request 1 of 3", "#16613"]], 40],
    ["agent", "Opened #16613: removes 4,213 lines of dead code and the tests for them.", 39],
    ["agent", "CI is red on #16613: unit (core-api) fails on a fixture the eval still imports.", 20],
    ["steps", [["read", "core-api/tests/fixtures/pricing.py"], ["edit", "core-api/tests/fixtures/pricing.py", "+3"], ["test", "pytest core-api/tests/eval -q", "88 passed"], ["run", "git push"]], 19],
    ["agent", "CI is green on #16613. Nothing else to fix.", 9],
    ["live", "Open pull request 2 of 3", 8, "2m 46s"],
  ],
  osprey: [
    ["you", "move our SIEM log sinks from Splunk to Datadog, staging first", 18],
    ["steps", [["read", "infra/logging/sinks.tf"], ["read", "infra/logging/variables.tf"], ["edit", "infra/logging/sinks.tf", "+14 −11"], ["edit", "infra/logging/variables.tf", "+4"], ["run", "terraform -chdir=infra/logging plan -var env=staging", "3 to change"]], 16],
    ["diff", "infra/logging/sinks.tf", 22, [
      [" ", 'resource "google_logging_project_sink" "siem" {'], ["-", '  destination = "splunk.acme.dev/hec"'], ["+", '  destination = "pubsub.googleapis.com/${var.datadog_topic}"'], [" ", '  filter      = "severity >= WARNING"'], ["+", "  unique_writer_identity = true"], [" ", "}"],
    ], 15],
    ["agent", "Staging's sinks point at Datadog in the plan: 3 to change, nothing destroyed. Applying needs your OK.", 1],
    ["ask", "Allow Bash?", "terraform -chdir=infra/logging apply -var env=staging", 1],
  ],
};

// What a thread changed, for the Changes view: path, A(dded) or M(odified), +, −.
const CHANGES = {
  avocet: [
    ["docs/embeds.md", "A", 13, 0], ["test/embed.test.mjs", "A", 6, 0], ["README.md", "M", 2, 0], ["plugin/ui/embed.css", "M", 5, 1], ["plugin/ui/app.js", "M", 3, 3],
    ["plugin/server/server.mjs", "M", 9, 3],
    ...["calendar", "chart", "code", "diff", "embed", "feed", "gauge", "heatmap", "image", "kanban", "link", "list", "map", "metric", "note", "table"].map((w) => [`plugin/ui/widgets/${w}.mjs`, "M", 1, 1]),
  ],
  finch: [["core-api/tests/fixtures/pricing.py", "M", 3, 0], ["core-api/tests/conftest.py", "M", 9, 4], ["core-api/tests/test_pricing_legacy.py", "D", 0, 612], ["core-api/tests/test_invoices_v1.py", "D", 0, 488], ["core-api/tests/test_coupons_v1.py", "D", 0, 1799], ["core-api/billing/legacy.py", "D", 0, 1310]],
  osprey: [["infra/logging/sinks.tf", "M", 14, 11], ["infra/logging/variables.tf", "M", 4, 0]],
};

// A file's text, for a tab of a file: the lines shown, with what changed marked.
const FILES = {
  "docs/embeds.md": [
    ["+", "# Embeds"], ["+", ""], ["+", "An embed shows another site inside a board card, full width."], ["+", ""], ["+", "## When to embed, and when to link"], ["+", ""],
    ["+", "- Embed a page you'd look at on the board: a chart, a status page."], ["+", "- Link a page you'd act on: a pull request, a ticket."], ["+", ""], ["+", "## Sites that refuse frames"], ["+", ""],
    ["+", "x.com, github.com and accounts.google.com send `X-Frame-Options`."], ["+", "They show as a link card."],
  ],
  "plugin/ui/embed.css": [[" ", ".embed {"], ["-", "  height: 480px;"], ["+", "  width: 100%;"], ["+", "  aspect-ratio: 16 / 10;"], [" ", "  border: 0;"], [" ", "  border-radius: 6px;"], [" ", "}"], [" ", ""], ["+", "@media (max-width: 600px) {"], ["+", "  .embed { aspect-ratio: 3 / 4; }"], ["+", "}"], [" ", ""], [" ", ".embed-card {"], [" ", "  display: grid;"], [" ", "  gap: 6px;"], [" ", "}"]],
  "infra/logging/sinks.tf": [[" ", 'resource "google_logging_project_sink" "siem" {'], [" ", '  name        = "siem-${var.env}"'], ["-", '  destination = "splunk.acme.dev/hec"'], ["+", '  destination = "pubsub.googleapis.com/${var.datadog_topic}"'], [" ", '  filter      = "severity >= WARNING"'], ["+", "  unique_writer_identity = true"], [" ", "}"]],
};

// The bottom panel: a thread's terminal, and the checks of its pull request.
const TERMINAL = {
  avocet: ["~/dev/dashy embed-phones $ npm test", "", "> dashy@0.4.0 test", "> node --test test/", "", "✔ embed fits a phone (3:4 under 600px) (41ms)", "✔ refused sites get a link card (12ms)", "✔ the frame is sandboxed (3ms)", "ℹ tests 15", "ℹ pass 15", "ℹ fail 0", "", "~/dev/dashy embed-phones $ "],
  finch: ["~/dev/platform daring-swan $ pytest core-api -q -x", "........................................................ [ 12%]", "........................................................ [ 31%]", "........................................................ [ 58%]", "........................................................ [ 87%]", "...........................                               [100%]", "1,902 passed in 11m 04s", "", "~/dev/platform daring-swan $ gh pr create --draft --title \"Pricing tests as parametrized cases\"", "Creating draft pull request for daring-swan-pricing into main in Acme-AI/platform", ""],
  osprey: ["~/dev/platform siem-datadog $ terraform -chdir=infra/logging plan -var env=staging", "", "  # google_logging_project_sink.siem will be updated in-place", "  ~ destination = \"splunk.acme.dev/hec\" -> \"pubsub.googleapis.com/dd-siem-staging\"", "", "Plan: 0 to add, 3 to change, 0 to destroy.", "", "~/dev/platform siem-datadog $ "],
};
const CHECKS = {
  finch: [["ok", "unit (core-api)", "6m 12s"], ["ok", "unit (billing)", "3m 40s"], ["ok", "lint", "48s"], ["ok", "typecheck", "1m 02s"], ["run", "e2e (checkout)", "4m so far"]],
  sandpiper: [["ok", "unit", "2m"], ["ok", "e2e", "6m"]],
};
