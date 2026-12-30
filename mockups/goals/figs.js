// The spec's drawings. Each is a .fig with a state of its own (F), drawn with the app's own markup and classes
// (Composer.tsx, bar/SettingsChip.tsx, the thread page), so what's new is only in spec.css. The lists come from data.js.
{
  const $$ = (s, at = document) => [...at.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  // `code` in a line of data.js.
  const code = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
  const i = (n, k = "") => `<svg class="i${k ? ` ${k}` : ""}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const face = (who, size = "av--xs", on = false) => `<span class="av ${size} av--pic" style="${HUES[who]}"><img alt="" draggable="false" src="${BIRDS[who]}">${on ? '<i class="on"></i>' : ""}</span>`;
  const nameOf = (x) => `${WHO[x.who].name} ${x.bird}`;
  const ASK_END = "What should be true at the end?";

  /* ---------- the box, and its chips ---------- */

  const ACCESS = { ask: ["Ask", "hand"], auto: ["Auto"], plan: ["Plan", "eye"], full: ["Full", "unlock"], admin: ["Admin", "key"] };
  const EFFORT = { "": "Default", low: "Low", medium: "Med", high: "High", max: "Max" };
  const risky = (k) => k === "full" || k === "admin";
  const seg = (label, key, names, on, note = "") =>
    `<div class="run-row"><span class="run-lbl">${label}</span><div class="seg" role="radiogroup" aria-label="${label}">${Object.entries(names)
      .map(([k, n]) => `<button type="button" role="radio" aria-checked="${k === on}" class="${k === on ? "is-on" : ""}${key === "access" && risky(k) ? " is-risk" : ""}" data-do="set" data-key="${key}" data-v="${k}">${n}</button>`)
      .join("")}</div>${note ? `<p class="run-note">${note}</p>` : ""}</div>`;
  const panel = (s) =>
    `<div class="fb-menu pk-menu run-menu" role="dialog" aria-label="Settings"><div class="fb-list"><div class="run-row"><span class="run-lbl">Agent</span><span class="run-val">${face(LEAD.who)}<span class="opt-v">Claude</span><small>@ orchard</small></span></div><div class="run-row"><span class="run-lbl">Model</span><span class="run-val"><span class="opt-v">Opus</span></span></div>${seg("Effort", "effort", EFFORT, s.effort || "")}${seg("Access", "access", Object.fromEntries(Object.entries(ACCESS).map(([k, [n]]) => [k, n])), s.access, s.access === "admin" ? `Never asks, anywhere in ${GROUP}.` : "")}</div></div>`;
  // The settings chip as the app has it.
  const says = (s) => {
    const [word, icon] = ACCESS[s.access];
    return `${face(s.who || LEAD.who)}<span class="opt-v opt-v--strong">${s.name || "Claude"}</span><span class="opt-v opt-model">${s.model || "Opus"}</span>${icon ? `<span class="opt-acc${risky(s.access) ? " opt-acc--risk" : ""}">${i(icon)}</span>` : ""}`;
  };
  const settings = (s) =>
    s.live
      ? `<span class="pk"><button class="opt" type="button" data-do="panel" aria-haspopup="dialog" aria-expanded="${!!s.panel}" aria-label="Settings: Claude, Opus, ${ACCESS[s.access][0]}">${says(s)}</button></span>`
      : `<span class="opt opt--static">${says(s)}</span>`;
  // Left out of the app: the switch in the box.
  const goalChip = (s) => `<button class="opt goal-chip" type="button" data-do="goal" aria-pressed="${!!s.goal}">${i("target")}<span class="opt-v">Goal</span></button>`;
  const place = `<span class="opt-pair"><span class="opt opt--static">${i("folder")}<span class="opt-v opt-v--strong">platform</span></span><span class="opt-slash" aria-hidden="true">/</span><span class="opt opt--static"><span class="opt-v">New worktree</span></span></span>`;
  const chips = (s, more = "") => `<div class="launch-opts chips">${settings(s)}${s.chip ? goalChip(s) : ""}${more}</div>`;
  const typed = (s, ph, label = "What the agent should do") => `<ab-box contenteditable="true" role="textbox" aria-multiline="true" aria-label="${label}" data-ph="${esc(s.goal && !s.ph ? ASK_END : ph)}">${esc(s.text)}</ab-box>`;
  const send = (word, icon = "arrowUp") => `<button class="compose-send" type="button" data-do="start">${i(icon)}<span class="q-lbl">${word}</span></button>`;
  // Start and the menu beside it (bar/StartButton.tsx).
  const pick = (s, v, icon, words) => `<button class="fb-row${!!s.goal === !!v ? " is-on" : ""}" type="button" role="menuitemradio" aria-checked="${!!s.goal === !!v}" data-do="pick" data-v="${v}"><span class="fb-face">${i(icon)}</span><span class="fb-nm">${words}</span>${!!s.goal === !!v ? i("check") : ""}</button>`;
  const start = (s) =>
    `<span class="start-split">${s.goal ? send("Start goal", "target") : send("Start")}<button class="compose-send start-more" type="button" data-do="menu" aria-label="More ways to start" aria-haspopup="menu" aria-expanded="${!!s.open}">${i("down")}</button></span>${s.open ? `<div class="fb-menu pk-menu start-menu" role="menu"><div class="fb-list">${pick(s, "", "arrowUp", "Start thread")}${pick(s, "goal", "target", "Start as a goal")}</div></div>` : ""}`;
  const compose = (s, { ph, more = "" }) =>
    `<section class="card compose compose--rail"><div class="compose-row"><div class="text-box">${typed(s, ph)}${s.chip ? send("Start") : start(s)}</div></div><div class="compose-bar"><div class="compose-opts">${chips(s, more)}</div>${s.panel ? panel(s) : ""}</div></section>`;

  /* ---------- the goal's bar, and the lead's card ---------- */

  const MARK = { live: "target", asleep: "target", needs: "hand", paused: "pause", stuck: "alert", over: "stop", done: "check" };
  // The bar as the app has it (thread/GoalBar.tsx). With `s`, a drawing's state, a press on that unfolds the rest.
  const bar = ([kind, word, why, time, act], s) =>
    `<div class="goalbar is-${kind}">${s ? `<button class="goalbar-t" type="button" aria-expanded="${!!s.more}" data-do="more">` : '<div class="goalbar-t">'}<span class="goalbar-i">${i(MARK[kind])}</span><span class="goalbar-w"><b>${esc(word)}${kind === "live" ? '<i class="pulse"></i>' : ""}${time ? ` <span class="goalbar-n"><time>${time}</time>${s ? i("down", "chev") : ""}</span>` : ""}</b><span>${why}</span></span>${s ? "</button>" : "</div>"}${act ? `<button class="btn btn--line btn--sm" type="button" data-do="act" data-v="${act}">${act}</button>` : ""}${s?.more ? more(s) : ""}</div>`;
  const more = (s) =>
    `<div class="goalbar-more"><section><h4 class="goal-h">Tasks <span class="muted">${s.done.size} of ${BOOKED.length} done</span></h4><ul class="task-list goal-tasks">${BOOKED.map((t) => {
      const done = s.done.has(t.title);
      const who = WHO[t.who] ? `${face(t.who)}${WHO[t.who].name}` : `<span class="av av--xs av--p">${t.who === "you" ? "Y" : t.who[1].toUpperCase()}</span>${t.who === "you" ? "You" : t.who}`;
      return `<li class="task${done ? " is-done" : ""}"><button class="tick-box${done ? " is-on" : ""}" type="button" role="checkbox" aria-checked="${done}" aria-label="${esc(t.title)}" data-do="act" data-v="${esc(t.title)}">${done ? i("check") : ""}</button><span class="task-text"><span class="task-t">${esc(t.title)}</span> ${t.day && !done ? `<span class="task-day chip${t.day === "Today" ? " is-today" : ""}">${i("calendar")}${t.day}</span>` : ""} <span class="chip chip--who">${who}</span></span></li>`;
    }).join("")}</ul></section><section><h4 class="goal-h">Earlier</h4><ol class="goal-checks">${EARLIER.map(([at, why]) => `<li><time>${at}</time><span>${esc(why)}</span></li>`).join("")}</ol></section><footer class="goal-f"><span>${EARLIER.length + 1} rounds</span><span class="btn btn--line btn--sm">${i("pencil")}Edit goal</span></footer></div>`;
  const tabs = `<div class="sp-tabs"><span class="is-on">${face(LEAD.who)}${nameOf(LEAD)}</span>${THREADS.map((t) => `<span>${face(t.who)}${nameOf(t)}</span>`).join("")}</div>`;
  const VERB = { live: "is working", asleep: "is working", needs: "needs you", paused: "is waiting for a prompt", done: "is done" };
  const lead = ({ title, state, list = "", s }) =>
    `<article class="card post lead" style="${HUES[LEAD.who]}"><header class="post-head">${face(LEAD.who, "", state[0] !== "done")}<div class="post-who"><b>${nameOf(LEAD)}</b> <span class="verb">${VERB[state[0]]}</span><div class="post-meta"><span class="chip chip--machine">${i("laptop")}orchard</span><span class="chip">🧹 ${GROUP}</span></div></div></header><p class="post-title">${esc(title)}</p>${bar(state.map(esc), s)}${list}</article>`;
  // What it asks on Needs you (post/Ask.tsx).
  const asks = (s, title, list, buttons, said) =>
    `<div class="ask"><p class="ask-flag">${i("hand")}Asks you</p><p class="ask-q">${title}</p>${list}${s.said ? `<p class="ask-said">${i("check")}${said[s.said]}</p>` : `<div class="ask-acts">${buttons.map((v, k) => `<button class="btn${k ? "" : " btn--dark"}" type="button" data-do="act" data-v="${v}">${v}</button>`).join("")}</div>`}</div>`;
  const plan = `<ol class="ask-steps">${PLAN.map((p, n) => `<li value="${n + 1}"><b>${esc(p.title)}</b><span>${face(p.who)}${p.there ? `Message ${p.there}` : WHO[p.who].name}</span></li>`).join("")}</ol>`;
  const planAsk = (s) => asks(s, "Start 3 threads and message 1?", plan, ["OK the plan", "Not yet"], { "OK the plan": "OK the plan", "Not yet": "Not yet" });

  /* ---------- each drawing ---------- */

  // A goal whose bar unfolds: a tick on a task there, and the bar's own button.
  const goal = (at, more = false) => ({ at, asleep: at, more, done: new Set(BOOKED.filter((t) => t.done).map((t) => t.title)) });
  const goalAct = (s, v) => {
    if (BOOKED.some((t) => t.title === v)) return void (s.done.delete(v) || s.done.add(v));
    s.at = v === "Pause" ? STATES[3] : s.asleep;
  };

  let run = 0; // the hero's own clock: a new start leaves the one before
  const F = {
    // The pick: the group's box, live. Start goal plays a goal's first minutes, with the plan to OK below Admin.
    box: {
      s: { live: true, open: true, goal: false, access: "auto", was: "auto", text: GOAL },
      draw: (s) => `${compose(s, { ph: `What should ${GROUP} work on?`, more: place })}${s.at ? lead({ title: s.title, state: s.at, list: s.at[0] === "needs" ? planAsk({}) : "" }) : ""}`,
      start(s, again) {
        if (!s.text.trim() || !s.goal) return;
        const [me, title, on] = [++run, s.text.trim(), s.access];
        const then = (ms, at) => setTimeout(() => me === run && (Object.assign(s, { at }), again()), ms);
        const asleep = ["asleep", "Waiting for 3 threads", "Not met yet: a run takes 24 minutes.", "4m", "Pause"];
        Object.assign(s, { title, on, text: "", goal: false, access: s.was, open: false, panel: false, asleep, at: ["live", "Working", title, "0m", "Pause"] });
        then(2200, on === "admin" ? asleep : ["needs", "Needs you", "Start 3 threads and message 1?", "2m", ""]);
      },
    },
    slash: {
      s: { goal: true, access: "admin", text: `/goal ${GOAL}` },
      draw: (s) => compose(s, { ph: `What should ${GROUP} work on?` }),
    },
    task: {
      s: { goal: true, access: "admin", text: "", ph: true },
      draw: (s) =>
        `<article class="card tk-page"><div class="wip-ref"><span class="wst">Open</span><span class="chip">${i("group")}${GROUP}</span></div><div class="tk-top"><span class="tick-box is-fixed"></span><p class="wip-title tk-title">Get CI on platform under 10 minutes</p></div></article>${compose(s, { ph: s.goal ? "Done when…" : "Start a thread" })}`,
    },
    running: {
      s: { access: "auto", name: "Claude finch", text: "/goal A CI run on platform takes under 10 minutes" },
      draw: (s) =>
        `<article class="card post" style="${HUES.claude}"><header class="post-head">${face("claude", "", true)}<div class="post-who"><b>Claude finch</b> <span class="verb">is waiting for a prompt</span><p class="post-title">Cut dead tests from core-api</p></div></header><div class="cmt cmt-agent"><div class="cmt-wide"><div class="cmt-bub"><b>Claude finch</b><p class="plain">20k lines can go. The other 14 minutes are in 3 places nobody works on.</p></div></div></div><div class="compose--rail reply"><div class="text-box">${typed(s, "Message Claude finch", "Reply")}${send("Send")}</div>${chips(s)}</div></article>`,
    },
    group: {
      s: {},
      draw: () =>
        `<div class="gr-line"><span class="gr-hero" style="--tint:#fae6f1">🧹</span><p class="gr-name">${GROUP}</p></div><section class="card rail-card goals"><p class="rail-h"><span>Goals<span class="n">2</span></span></p>${[
          ["asleep", "A CI run on platform takes under 10 minutes", `${face("claude")}Claude kestrel waits for 3 threads`],
          ["done", "The old SIEM is off", `${face("codex")}Codex plover, met yesterday`],
        ]
          .map(([k, t, line]) => bar([k, t, line]))
          .join("")}</section>`,
    },
    // The first pick, before the menu took its place.
    switch: {
      s: { chip: true, goal: true, access: "admin", text: GOAL },
      draw: (s) => compose(s, { ph: `What should ${GROUP} work on?`, more: place }),
      on: (s) => (s.access = s.goal ? "admin" : "auto"),
    },
    form: {
      s: { kind: "goal" },
      draw: (s) =>
        `<section class="card form"><div class="compose-sheet-grab"></div><div class="seg seg--two" role="radiogroup" aria-label="Start a">${[["thread", "Thread"], ["goal", "Goal"]].map(([k, n]) => `<button type="button" role="radio" aria-checked="${s.kind === k}" class="${s.kind === k ? "is-on" : ""}" data-do="set" data-key="kind" data-v="${k}">${n}</button>`).join("")}</div>${
          s.kind === "goal"
            ? [["Goal", "A CI run takes under 10 minutes"], ["Done when", "3 runs on main in a row"], ["Stop after", "No limit"], ["Access", "Admin"]].map(([k, v]) => `<div class="fld"><span>${k}</span><b>${v}</b></div>`).join("")
            : `<div class="fld fld--one"><span>What should ${GROUP} work on?</span></div>`
        }<div class="form-end">${send("Start")}</div></section>`,
    },
    card: {
      s: goal(STATES[1]),
      draw: (s) => lead({ title: GOAL, state: s.at, list: tabs, s }),
      act: goalAct,
    },
    booked: {
      s: goal(["asleep", "Waiting for you", ...STATES[1].slice(2)], true),
      draw: (s) => `<section class="card booked">${bar(s.at.map(esc), s)}</section>`,
      act: goalAct,
    },
    plan: { s: {}, draw: planAsk, act: (s, v) => (s.said = v) },
    ask: {
      s: {},
      draw: (s) => asks(s, "Archive Codex wren?", `<p class="ask-text">Allow for this goal covers every thread in ${GROUP}.</p>`, ["Allow", "Allow for this goal", "Deny"], { Allow: "Allowed", "Allow for this goal": "Allowed until the goal is over", Deny: "Denied" }),
      act: (s, v) => (s.said = v),
    },
  };
  // The hero's plan, OK'd: on with the goal. Its Pause too.
  F.box.act = (s, v) => (s.at = v === "Pause" ? ["paused", "Paused", "3 threads still work.", "5m", "Resume"] : v === "Not yet" ? ["needs", "Needs you", "What should the plan say?", "3m", "Answer"] : s.asleep);

  function draw(el, focus) {
    const f = F[el.dataset.fig];
    el.innerHTML = f.draw(f.s);
    if (focus) el.querySelector(focus)?.focus({ preventScroll: true });
  }
  // What's typed, kept through a redraw.
  const keep = (el) => {
    const box = el.querySelector("ab-box");
    if (box) F[el.dataset.fig].s.text = box.textContent;
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-do]");
    // A press outside the box's settings or its menu closes them.
    const open = (F.box.s.panel && !e.target.closest(".run-menu") && b?.dataset.do !== "panel") || (F.box.s.open && !e.target.closest('[data-fig="box"] .start-menu') && b?.dataset.do !== "menu");
    const el = b?.dataset.do ? b.closest("[data-fig]") : null;
    if (open) {
      const box = document.querySelector('[data-fig="box"]');
      keep(box);
      Object.assign(F.box.s, { panel: false, open: false });
      if (el !== box) draw(box);
    }
    if (!el) return;
    const f = F[el.dataset.fig];
    const { do: what, key, v } = b.dataset;
    keep(el);
    const at = `[data-do="${what}"]${key ? `[data-key="${key}"]` : ""}${v ? `[data-v="${CSS.escape(v)}"]` : ""}`;
    if (what === "panel") f.s.panel = !f.s.panel;
    if (what === "menu") f.s.open = !f.s.open;
    if (what === "more") f.s.more = !f.s.more;
    if (what === "goal") f.on?.((f.s.goal = !f.s.goal) || true ? f.s : f.s);
    // Access follows the pick, and goes back with it unless you picked another since.
    if (what === "pick") {
      const goal = v === "goal";
      if (goal !== !!f.s.goal) Object.assign(f.s, { goal }, goal ? { was: f.s.access, access: "admin" } : f.s.access === "admin" ? { access: f.s.was || "auto" } : {});
      f.s.open = false;
    }
    if (what === "set") f.s[key] = v;
    if (what === "act") f.act?.(f.s, v);
    if (what === "start") f.start?.(f.s, () => (keep(el), draw(el)));
    draw(el, what === "pick" ? '[data-do="menu"]' : at);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !(F.box.s.panel || F.box.s.open)) return;
    const el = document.querySelector('[data-fig="box"]');
    const back = F.box.s.panel ? '[data-do="panel"]' : '[data-do="menu"]';
    keep(el);
    Object.assign(F.box.s, { panel: false, open: false });
    draw(el, back);
  });

  /* ---------- the lists ---------- */

  const pc = (x, of) => `${((x / of) * 100).toFixed(2)}%`;
  const L = {
    states: () => STATES.map((s) => `<li>${bar(s.map(esc))}<p>${esc(s[5])}</p></li>`).join(""),
    powers: () =>
      `<div role="row" class="is-head"><span role="columnheader">A lead can</span><span role="columnheader">Now</span><span role="columnheader">Below Admin</span></div>${POWERS.map(([a, b, c]) => `<div role="row"><b role="cell">${esc(a)}</b><span role="cell" data-l="Now">${esc(b)}</span><span role="cell" data-l="Below Admin">${esc(c)}</span></div>`).join("")}`,
    rounds: () =>
      `${ROUNDS.map((r) => {
        const dot = (t, k = "") => `<i class="dot-r ${k}" style="left:${pc(t, 62)}"></i>`;
        const sleep = r.news ? `<i class="zz" style="left:${pc(r.at.at(-1), 62)};width:${pc(r.news - r.at.at(-1), 62)}"></i><i class="news" style="left:${pc(r.news, 62)}"></i>` : "";
        return `<div class="rd${r.waste ? " is-waste" : ""}"><p><b>${r.name}</b><span>${r.says}</span></p><div class="track">${sleep}${r.at.map((t) => dot(t)).join("")}${(r.after || []).map((t) => dot(t)).join("")}${r.met ? dot(r.met, "is-met") : ""}</div></div>`;
      }).join("")}<div class="axis">${[0, 20, 40, 60].map((t) => `<span style="left:${pc(t, 62)}">${t ? `${t} s` : "0"}</span>`).join("")}</div><p class="key"><span class="is-waste"><i class="dot-r"></i>a round for nothing</span><span><i class="dot-r"></i>a round</span><span><i class="dot-r is-met"></i>met</span><span><i class="zz"></i>asleep</span><span><i class="news"></i>the news</span></p>`,
    lanes: () => {
      const of = LANES.long;
      const seg = ([a, b, k = ""]) => `<i class="${k ? `is-${k}` : ""}" style="left:${pc(a, of)};width:${pc(b - a, of)}"></i>`;
      const wakes = LANES.threads.map(([, , parts], n) => `<i class="wake" style="left:${pc(parts.at(-1)[1], of)};--n:${n + 1}"></i>`).join("");
      return `<div class="lane is-lead"><p><span><b>Claude kestrel</b> leads</span></p><div class="track">${LANES.lead.map(seg).join("")}</div>${wakes}</div>${LANES.threads.map(([n, w, parts]) => `<div class="lane"><p><span><b>${n}</b> ${w}</span></p><div class="track">${parts.map(seg).join("")}</div></div>`).join("")}<div class="axis">${LANES.marks.map(([t, w]) => `<span style="left:${pc(t, of)}">${w}</span>`).join("")}</div>`;
    },
    runs: () => RUNS.map(([who, model, s, rounds]) => `<div role="row"><b role="cell">${esc(who)}</b><span role="cell">${esc(model)}</span><span role="cell">Done in ${s} seconds, ${rounds} round${rounds === 1 ? "" : "s"}, 1 plan to OK</span></div>`).join(""),
    agents: () =>
      AGENTS.map((a) => `<section class="${a.rows ? "is-full" : ""}"><h3>${esc(a.name)} <span class="sp-tag${a.how.startsWith("Tried") ? " is-first" : a.how.startsWith("Read") ? "" : " is-out"}">${a.how}</span>${a.docs ? ` <a class="docs" href="${a.docs}">Docs</a>` : ""}</h3>${a.rows ? `<dl>${a.rows.map(([k, v]) => `<dt>${k}</dt><dd>${code(v)}</dd>`).join("")}</dl>` : `<p>${code(a.text)}</p>`}</section>`).join(""),
    steps: () => STEPS.map(([t, size, what, files]) => `<li><h3>${esc(t)} <span class="sp-tag${size === "Built" ? " is-first" : ""}">${size}</span></h3><p>${esc(what)}</p><p class="files">${files.split(", ").map((f) => `<code>${esc(f)}</code>`).join(" ")}</p></li>`).join(""),
    calls: () => CALLS.map(([q, mine, or]) => `<section><h3>${esc(q)}</h3><p>${esc(mine)}</p><p><b>Or.</b> ${esc(or)}</p></section>`).join(""),
  };
  for (const el of $$("[data-list]")) el.innerHTML = L[el.dataset.list]();
  for (const el of $$("[data-fig]")) draw(el);
}
