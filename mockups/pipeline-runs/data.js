// The mock's sample data: the agents of one machine, two pipelines, and what one run of each did, visit by visit.
const EFFORT = { off: "Off", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
const SHORT = { medium: "Med", xhigh: "X-high" };
const ACCESS = {
  ask: { text: "Ask", icon: "hand", note: "asks before commands and edits" },
  auto: { text: "Auto", icon: "", note: "asks only when a command is risky" },
  plan: { text: "Plan", icon: "eye", note: "reads and plans, changes nothing" },
  full: { text: "Full", icon: "unlock", note: "never asks" },
};
const CLAUDE = {
  models: [{ id: "opus", name: "Opus" }, { id: "sonnet", name: "Sonnet" }, { id: "haiku", name: "Haiku" }, { id: "fable", name: "Fable" }],
  efforts: ["low", "medium", "high", "xhigh", "max"], modes: ["ask", "auto", "plan", "full"],
};
const AGENTS = {
  claude: { name: "Claude", ...CLAUDE },
  "claude-work": { name: "Claude Work", ...CLAUDE },
  codex: {
    name: "Codex", models: [{ id: "gpt-6.3-astra", name: "GPT-6.3-Astra" }, { id: "gpt-6.1-sol", name: "GPT-6.1-Sol" }, { id: "gpt-6-luna", name: "GPT-6-Luna" }],
    efforts: ["low", "medium", "high", "xhigh"], modes: ["ask", "auto", "plan", "full"],
  },
  antigravity: {
    name: "Antigravity", models: [{ id: "gemini-4-neon", name: "Gemini 4 Neon" }, { id: "sonnet-5.5", name: "Sonnet 5.5" }],
    efforts: ["low", "medium", "high", "xhigh"], modes: ["ask", "auto", "plan", "full"],
  },
  grok: {
    name: "Grok", models: [{ id: "grok-4.7", name: "Grok 4.7" }, { id: "grok-4.5", name: "Grok 4.5", efforts: ["low", "high"] }, { id: "fast", name: "Fast", efforts: [] }],
    efforts: ["low", "high", "xhigh"], modes: ["ask", "auto", "full"],
  },
  dsh: {
    name: "DeepSeek", models: [{ id: "v4-flash", name: "V4 Flash" }, { id: "v4-pro", name: "V4 Pro" }],
    efforts: ["off", "low", "high", "max"], modes: ["ask", "auto", "plan", "full"],
  },
  hermes: {
    name: "Hermes", models: [{ id: "n1", name: "Hermes 4", by: "Nous" }, { id: "o1", name: "Gemini 4 Neon", by: "OpenRouter" }, { id: "o2", name: "V4 Pro", by: "OpenRouter" }],
    efforts: [], modes: ["ask", "auto", "full"],
  },
};
const who = (agent, model, effort, mode) => ({ agent, model, effort, mode });
const step = (id, name, w, text, out, to) => ({ id, name, who: w, text, out, to });
const gate = (id, ask, to) => ({ id, name: "Approval", gate: true, ask, to });

const PIPES = {
  issue: {
    name: "Issue to PR", asks: "The issue", when: "Manually", last: { state: "succeeded", ago: "2h ago" },
    steps: [
      step("repro", "Reproduce", who("claude", "opus", "high", "auto"),
        "Read the report and find the code behind the problem. Write one test that fails because of the problem, and change nothing else.\n\nName the cause in one sentence: the file, the function, and why.",
        "The cause, and a failing test", [{ to: "fix", when: "Reproduced" }, { to: "reply", when: "Can't reproduce" }]),
      { ...step("reply", "Reply", who("claude", "haiku", "low", "plan"), "Write a reply to the person who reported the problem. Ask for the one detail that's missing.", "The reply", []), under: "fix" },
      step("fix", "Fix", who("codex", "gpt-6.1-sol", "xhigh", "auto"),
        "Make the failing test pass with the smallest change that fixes the cause. Then look for every other caller with the same problem.\n\nKeep public names and types as they are.",
        "What changed, by file", [{ to: "check" }]),
      step("check", "Check", who("grok", "grok-4.7", "high", "ask"),
        "Try to prove the fix wrong. Run every test, then try what the tests leave out: other time zones, an empty shop, the last minute of a day.\n\nTake a picture of every screen the change touches, before and after.",
        "What was tried, and what failed", [{ to: "ok", when: "All good" }, { to: "fix", when: "Something's wrong" }]),
      gate("ok", "Open the pull request?", [{ to: "pr" }]),
      step("pr", "Pull request", who("dsh", "v4-flash", "low", "full"),
        "Commit on a new branch and open a pull request. Say what was wrong, what changed and how to try the change, in under 120 words.",
        "The pull request's link", []),
    ],
  },
  news: {
    name: "Weekly newsletter", asks: "The issue's theme", when: "Thursdays at 09:00", last: { state: "waiting", ago: "now" },
    steps: [
      step("topics", "Topics", who("grok", "grok-4.7", "low", "ask"), "Find three topics for this week's issue.", "Three topics, a line each", [{ to: "ok1" }]),
      gate("ok1", "Which topic?", [{ to: "draft" }]),
      step("draft", "Draft", who("claude", "opus", "max", "plan"), "Write the issue in 600 words.", "The draft", [{ to: "facts" }]),
      step("facts", "Fact check", who("codex", "gpt-6.3-astra", "high", "auto"), "Check every fact against the interview, and fix the draft.", "What was wrong", [{ to: "pics" }]),
      step("pics", "Pictures", who("antigravity", "gemini-4-neon", "medium", "auto"), "Make three pictures for the top of the issue, 1600 × 900.", "Three pictures", [{ to: "ok2" }]),
      gate("ok2", "Use these pictures?", [{ to: "layout" }]),
      step("layout", "Layout", who("claude-work", "sonnet", "medium", "auto"), "Lay the issue out as an email.", "The email", [{ to: "lang" }]),
      step("lang", "Translate", who("dsh", "v4-pro", "high", "auto"), "Translate the issue into Portuguese and German.", "Two translations", [{ to: "test" }]),
      step("test", "Test email", who("hermes", "n1", "", "auto"), "Send the issue to the test list, and check every link.", "Every link, checked", [{ to: "ok3" }]),
      gate("ok3", "Send to 4,210 readers?", [{ to: "send" }]),
      step("send", "Send", who("hermes", "n1", "", "auto"), "Send the issue to every reader.", "How many went out", [{ to: "post" }]),
      step("post", "Post", who("grok", "fast", "", "auto"), "Post the issue's first line, with a link.", "The post's link", []),
    ],
  },
  review: {
    name: "Second opinion", asks: "The question", when: "Manually", last: { state: "succeeded", ago: "yesterday" },
    steps: [
      step("write", "Write", who("codex", "gpt-6.3-astra", "high", "plan"), "Answer the question.", "The answer", [{ to: "doubt" }]),
      step("doubt", "Doubt", who("claude", "opus", "max", "plan"), "Find what's wrong with the answer.", "What's wrong", [{ to: "write", when: "Something's wrong" }, { to: "short", when: "All good" }]),
      step("short", "Shorten", who("claude", "haiku", "low", "plan"), "Cut the answer to five lines.", "Five lines", []),
    ],
  },
};

// ---------- the pictures ----------
const svg = (w, h, inside) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${inside}</svg>`)}`;
const shop = (total, orders, note, color) => svg(640, 400, `<rect width="640" height="400" fill="#f4f1ea"/><rect width="640" height="54" fill="#20352f"/><circle cx="32" cy="27" r="10" fill="#ffc94d"/><text x="54" y="33" font-family="Geist, sans-serif" font-size="18" font-weight="700" fill="#fff">tinyshop</text><text x="608" y="33" text-anchor="end" font-family="Geist, sans-serif" font-size="16" fill="#cfe0d6">Athens, 00:10</text><text x="32" y="104" font-family="Geist, sans-serif" font-size="26" font-weight="700" fill="#20352f">Orders</text><rect x="32" y="126" width="576" height="110" rx="8" fill="#fff"/><text x="54" y="160" font-family="Geist, sans-serif" font-size="16" fill="#5b6b64">Today</text><text x="54" y="210" font-family="Geist, sans-serif" font-size="42" font-weight="700" fill="#20352f">${total}</text><text x="586" y="206" text-anchor="end" font-family="Geist, sans-serif" font-size="18" fill="#5b6b64">${orders}</text><rect x="32" y="252" width="576" height="46" rx="8" fill="#fff"/><rect x="32" y="306" width="576" height="46" rx="8" fill="#fff" opacity=".6"/><text x="54" y="281" font-family="Geist, sans-serif" font-size="16" fill="#20352f">${note}</text><circle cx="584" cy="275" r="6" fill="${color}"/>`);
const PICS = {
  before: { name: "before.png", src: shop("€1,284.00", "37 orders", "Wed, Dec 16, 23:41", "#c8402c") },
  after: { name: "after.png", src: shop("€36.00", "1 order", "Thu, Dec 17, 00:04", "#23845a") },
  oven: { name: "oven.png", src: svg(640, 360, `<rect width="640" height="360" fill="#241a26"/><path d="M150 360V210a170 170 0 0 1 340 0v150z" fill="#4a2b33"/><path d="M186 360V214a134 134 0 0 1 268 0v146z" fill="#ff8a3c"/><path d="M216 360V222a104 104 0 0 1 208 0v138z" fill="#ffc45a"/><ellipse cx="320" cy="312" rx="86" ry="34" fill="#a9592b"/><ellipse cx="320" cy="302" rx="86" ry="34" fill="#d98a43"/><path d="M276 292l22 20M306 284l22 24M338 282l20 24" stroke="#fff1d2" stroke-width="7" stroke-linecap="round"/>`) },
  loaves: { name: "loaves.png", src: svg(640, 360, `<rect width="640" height="360" fill="#f6d9a8"/>${[0, 1, 2].flatMap((y) => [0, 1, 2, 3, 4].map((x) => `<g transform="translate(${x * 142 + (y % 2) * -70 + 20} ${y * 122 + 34}) rotate(${(x + y) % 2 ? 14 : -10} 55 32)"><rect width="112" height="62" rx="31" fill="${x === 2 && y === 1 ? "#d5472f" : "#c57a34"}"/><path d="M30 18l12 26M52 16l12 30M74 18l10 26" stroke="#f9e5bf" stroke-width="6" stroke-linecap="round"/></g>`)).join("")}`) },
  street: { name: "street.png", src: svg(640, 360, `<rect width="640" height="360" fill="#16264a"/><circle cx="520" cy="78" r="34" fill="#fbe7a8"/><circle cx="505" cy="70" r="30" fill="#16264a"/><path d="M0 360V170h120v-40h110v230zM410 360V150h100v-30h130v240z" fill="#0d1832"/><path d="M230 360V120h180v240z" fill="#22386b"/><rect x="254" y="222" width="86" height="94" fill="#ffd26a"/><rect x="354" y="222" width="38" height="138" fill="#ffb84a"/><path d="M244 196h162l12 26H232z" fill="#d5472f"/><path d="M268 300h20v-12a10 10 0 0 0-20 0zM302 300h26v-9a13 13 0 0 0-26 0z" fill="#9a4f1e"/><g fill="#fbe7a8"><circle cx="80" cy="60" r="3"/><circle cx="190" cy="40" r="2.5"/><circle cx="330" cy="70" r="3"/><circle cx="600" cy="150" r="2.5"/></g>`) },
};

// ---------- what the runs did ----------
// `i`: the visit a run is at. `state`: running, waiting, failed, stopped or succeeded. A visit's `inside` is its step's own
// thread; `text` is what the step hands over, which is all the run's thread shows.
const RUNS = {
  orders: {
    pipe: "issue", title: "Orders page shows yesterday's total after midnight", folder: "tinyshop", branch: "orders-day", started: "18:02",
    input: "Three shops in Berlin and Athens still see yesterday's total after midnight.",
    visits: [
      {
        s: "repro", secs: 372, at: "18:08", live: ["Reading src/orders/day.ts", "Running test/orders.test.ts", "Writing test/orders-day.test.ts"],
        text: "Reproduced with a shop in Athens: the total stays on yesterday's until 02:00. <code>dayOf()</code> cuts the day at midnight in UTC, not in the shop's time zone.", files: ["orders-day.test.ts"],
        inside: [
          { say: "The total comes from <code>dayOf()</code> in <code>src/orders/day.ts</code>. Checking which midnight that uses." },
          { edit: ["test/", "orders-day.test.ts", 4, 0, true], diff: [["+", 1, 'test("a day starts at the shop\'s midnight", () => {'], ["+", 2, '  const at = new Date("2026-12-16T22:10:00Z");'], ["+", 3, '  equal(dayOf(at, "Europe/Athens"), "2026-12-17");'], ["+", 4, "});"]] },
        ],
      },
      {
        s: "fix", secs: 544, at: "18:17", live: ["Reading every caller of dayOf()", "Editing src/orders/day.ts", "Running test/orders-day.test.ts"],
        text: "<code>dayOf()</code> now takes the shop's time zone, and the Orders page passes the shop's. The new test passes.", changes: [2, 3, 3],
        inside: [
          { say: "The function has no idea which shop is asking. Passing the time zone in from the page." },
          { edit: ["src/orders/", "day.ts", 2, 2], diff: [["-", 11, "export function dayOf(at: Date) {"], ["-", 12, "  return at.toISOString().slice(0, 10);"], ["+", 11, "export function dayOf(at: Date, zone: string) {"], ["+", 12, '  return new Intl.DateTimeFormat("sv", { timeZone: zone }).format(at);'], [" ", 13, "}"]] },
          { edit: ["src/orders/", "page.tsx", 1, 1], diff: [["-", 38, "  const today = dayOf(now);"], ["+", 38, "  const today = dayOf(now, shop.zone);"]] },
        ],
      },
      {
        s: "check", secs: 251, at: "18:21", live: ["Running 212 tests", "Trying a shop in São Paulo", "Opening the weekly report"], back: "fix",
        text: "The weekly report calls <code>dayOf()</code> too, with no time zone, so Monday's total lands on Sunday.",
        inside: [
          { say: "All 212 tests pass. Trying what the tests leave out." },
          { ran: "node scripts/weekly.ts --shop athens", out: "Sun Dec 13   €2,310.00\nMon Dec 14   €0.00" },
        ],
      },
      {
        s: "fix", secs: 402, at: "18:28", live: ["Reading src/reports/weekly.ts", "Editing src/reports/weekly.ts", "Running 212 tests"],
        text: "The weekly report passes the shop's time zone too. No other caller leaves the time zone out.", changes: [1, 1, 1],
        inside: [
          { edit: ["src/reports/", "weekly.ts", 1, 1], diff: [["-", 52, "  const day = dayOf(order.at);"], ["+", 52, "  const day = dayOf(order.at, shop.zone);"]] },
        ],
      },
      {
        s: "check", secs: 318, at: "18:33", live: ["Running 212 tests", "Trying 23:59 and 00:01 in three time zones", "Taking pictures of the Orders page"],
        text: "All 212 tests pass. The total changes at 00:00 in Berlin, Athens and São Paulo, and the weekly report adds up.", pics: ["before", "after"],
        inside: [
          { ran: "npm test", out: "212 passed" },
          { ran: "node scripts/weekly.ts --shop athens", out: "Sun Dec 13   €1,870.00\nMon Dec 14   €440.00" },
        ],
      },
      { s: "ok", at: "18:40" },
      {
        s: "pr", secs: 64, at: "18:41", live: ["Committing 4 files", "Pushing orders-day", "Opening the pull request"],
        text: "Opened the pull request.", pr: { n: 482, title: "Orders: a day starts at the shop's midnight", add: 8, del: 4 },
        inside: [{ ran: "git push -u origin orders-day", out: "orders-day -> orders-day" }],
      },
    ],
  },
  issue31: {
    pipe: "news", title: "Issue 31: the bakery with one oven", folder: "newsletter", branch: "main", started: "09:00", scheduled: true,
    input: "Issue 31, out on Thursday.",
    visits: [
      { s: "topics", secs: 180, at: "09:03", text: "Three topics: a ferry that sells out in winter, a bakery with one oven, and a map drawn by readers.", inside: [{ say: "Reading the last ten issues, so no topic comes twice." }] },
      { s: "ok1", at: "09:20", said: "The bakery." },
      { s: "draft", secs: 660, at: "09:31", text: "640 words, 3 minutes to read. Opens on the oven at 4 in the morning.", files: ["issue-31.md"], inside: [{ say: "Starting from the interview, with the oven as the thread through the piece." }] },
      { s: "facts", secs: 300, at: "09:36", text: "Checked 14 facts against the interview. One was wrong: the oven is from 1974, not 1947. Fixed in the draft.", changes: [1, 1, 1], inside: [{ edit: ["issues/", "issue-31.md", 1, 1], diff: [["-", 14, "The oven, from 1947, takes forty loaves."], ["+", 14, "The oven, from 1974, takes forty loaves."]] }] },
      { s: "pics", secs: 420, at: "09:43", text: "Three pictures, 1600 × 900.", pics: ["oven", "loaves", "street"], inside: [{ say: "One close, one pattern, one street at 4 in the morning." }] },
      { s: "ok2", at: "09:50" },
      { s: "layout", secs: 200, at: "09:54", live: ["Laying out the email", "Checking the email at 390 pixels"], text: "The email reads well at 390 and 640 pixels.", files: ["issue-31.html"], inside: [] },
      { s: "lang", secs: 190, at: "09:58", live: ["Translating into Portuguese", "Translating into German"], text: "Portuguese and German, in the same layout.", files: ["issue-31.pt.html", "issue-31.de.html"], inside: [] },
      { s: "test", secs: 90, at: "10:00", live: ["Sending to the test list", "Checking 11 links"], text: "Went to 4 test addresses. All 11 links work.", inside: [] },
      { s: "ok3", at: "10:05" },
      { s: "send", secs: 60, at: "10:06", live: ["Sending to 4,210 readers"], text: "Sent to 4,210 readers.", inside: [] },
      { s: "post", secs: 30, at: "10:07", live: ["Writing the post"], text: "Posted, with the link.", inside: [] },
    ],
  },
};
