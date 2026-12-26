// The mock: one state (S), drawn again on every change but typing, which only redraws the map and the header. Its
// markup and classes are the app's own (Pipelines.tsx, WorkflowMap.tsx, Run.tsx, SettingsChip.tsx, SchedulePicker.tsx,
// SendBox.tsx) and its map is the app's (MAP, from diagram.ts), so what's new is in mock.css.
{
  const $ = (s, at = document) => at.querySelector(s);
  const $$ = (s, at = document) => [...at.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const i = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const copy = (x) => structuredClone(x);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  let ids = 0;
  const uid = () => `new-${++ids}`;
  const hex = () => Array.from({ length: 8 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");

  let S;
  function open(wf, more = {}) {
    const at = copy(wf);
    for (const s of at.stages) for (const g of s.gates) g.gid ||= uid();
    S = { view: "flow", edit: false, wf: at, saved: copy(at), touched: [], undo: [], sel: at.start, sheet: false, menu: null, did: null, busy: false, ...more };
  }
  const find = (id) => S.wf.stages.find((s) => s.id === id);
  const face = (kind, size = "av--xs") => `<span class="av ${size} av--pic"><img alt="" draggable="false" src="${BIRDS[kind]}"></span>`;

  // ---------- when a workflow starts ----------
  const words = ({ how, time, day, every }) => {
    const n = Number(every);
    return { manual: "Manually", hourly: "Every hour", daily: `Daily at ${time}`, weekdays: `Weekdays at ${time}`, weekly: `${DAYS[day]}s at ${time}`, every: n % 60 ? `Every ${n} minutes` : `Every ${n === 60 ? "hour" : `${n / 60} hours`}` }[how];
  };
  function next({ how, time, day, every }) {
    const at = new Date();
    if (how === "hourly" || how === "every") at.setMinutes(at.getMinutes() + (how === "hourly" ? 60 : Number(every)) - (at.getMinutes() % (how === "hourly" ? 60 : Math.min(60, Number(every)))), 0, 0);
    else {
      const [h, m] = time.split(":").map(Number);
      const ok = (d) => how === "daily" || (how === "weekly" ? d.getDay() === Number(day) : d.getDay() % 6 !== 0);
      at.setHours(h, m, 0, 0);
      while (at <= new Date() || !ok(at)) at.setDate(at.getDate() + 1);
    }
    return `${at.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  }
  const timed = (wf) => wf.schedule.how !== "manual";

  // ---------- changing the steps ----------
  const push = () => S.undo.push(copy({ wf: S.wf, touched: S.touched, sel: S.sel }));
  const touch = (id) => S.touched.includes(id) || S.touched.push(id);
  function undo() {
    const was = S.undo.pop();
    if (was) Object.assign(S, was, { did: null, menu: null });
  }
  const dirty = () => JSON.stringify(S.wf) !== JSON.stringify(S.saved) || !S.saved.commit;
  // The arrows in the order the map draws them, with where each starts.
  const arrows = (wf) => [{ start: true }, ...wf.stages.flatMap((s) => [...s.gates.map((_, n) => ({ s: s.id, gate: n })), ...s.to.map((_, n) => ({ s: s.id, to: n }))])];
  function addStep(a, more = {}) {
    const { wf } = S;
    const s = a.start ? find(wf.start) : find(a.s);
    const n = { ...stage(uid(), "New step", s.agent, ""), model: s.model, ...more };
    if (a.start) {
      n.to = [{ stage: wf.start, when: "" }];
      wf.start = n.id;
      wf.stages.unshift(n);
    } else {
      let at = wf.stages.indexOf(s) + 1;
      if (a.gate != null) {
        n.gates = s.gates.splice(a.gate);
        n.to = s.to;
        s.to = [{ stage: n.id, when: "" }];
      } else {
        const to = s.to[a.to].stage;
        const target = wf.stages.findIndex((x) => x.id === to);
        n.to = [{ stage: to, when: "" }];
        s.to[a.to].stage = n.id;
        if (s.to.length > 1) at = target < 0 ? wf.stages.length : target > at ? target : at;
      }
      wf.stages.splice(at, 0, n);
    }
    S.sel = n.id;
    return n;
  }
  function addGate(a, more = {}) {
    const s = find(a.s);
    const g = { gid: uid(), ...gate("Your OK", "", ""), ...more };
    s.gates.splice(a.gate ?? s.gates.length, 0, g);
    S.sel = `${s.id}/${g.gid}`;
    return g;
  }
  function removeStep(id) {
    const { wf } = S;
    const s = find(id), to = s.to[0].stage === id ? "end" : s.to[0].stage;
    if (wf.start === id) wf.start = to === "end" ? wf.stages.find((x) => x.id !== id).id : to;
    wf.stages = wf.stages.filter((x) => x.id !== id);
    for (const x of wf.stages) for (const t of x.to) if (t.stage === id) t.stage = to;
    S.sel = to === "end" ? wf.stages.at(-1).id : to;
  }
  // Steps nothing leads to: the workflow can't be saved until each has a way in.
  function lost(wf) {
    const seen = new Set(), go = (id) => {
      if (id === "end" || seen.has(id)) return;
      seen.add(id);
      for (const t of wf.stages.find((s) => s.id === id)?.to || []) go(t.stage);
    };
    go(wf.start);
    return wf.stages.filter((s) => !seen.has(s.id));
  }
  function mark(key) {
    if (!S.edit || !S.saved.commit) return "";
    const [id, gid] = key.split("/");
    if (key === "start") return JSON.stringify(S.wf.schedule) !== JSON.stringify(S.saved.schedule) ? "Changed" : "";
    const was = S.saved.stages.find((s) => s.id === id);
    if (!was || (gid && !was.gates.some((g) => g.gid === gid))) return "New";
    return S.touched.includes(key) ? "Changed" : "";
  }
  const changes = () => {
    const keys = ["start", ...S.wf.stages.flatMap((s) => [s.id, ...s.gates.map((g) => `${s.id}/${g.gid}`)])];
    const gone = S.saved.stages.filter((s) => !find(s.id)).length;
    return Math.max(1, keys.filter(mark).length + gone + Number(S.wf.name !== S.saved.name));
  };

  // ---------- the page around, as the app has it ----------
  const top = () => `<header class="top"><div class="top-left"><button class="menu-btn" type="button" aria-label="Menu">${i("menu")}</button><a class="wordmark" href="#list">agentbook</a></div><div class="search search--btn"><button class="search-trigger" type="button" aria-label="Search">${i("search")}<span class="search-label">Search</span><kbd>⌘K</kbd></button></div><div class="top-right"><span><a class="me" href="#list" aria-label="Demo"><span class="av av--sm you">D</span></a></span></div></header>
    <header class="top top--phone"><div class="top-left"><button class="top-you" type="button" aria-label="Menu"><span class="av av--sm you">D</span></button></div><a class="wordmark" href="#list">agentbook</a><div class="top-right"><button class="round search-btn" type="button" aria-label="Search">${i("search")}</button></div></header>`;
  const TABS = [["About"], ["Threads", 34], ["Workspaces", 2], ["Agents", 5], ["Routines", 1], ["Pipelines"], ["Machines", 2], ["Contacts", 1]];
  const profile = () => `<section class="profile-top person-top"><div class="profile-in"><nav class="tabs" aria-label="Profile">${TABS.map(([t, n]) => `<a href="#list"${t === "Pipelines" ? ' class="is-on"' : ""}>${t}${n ? `<span class="n">${n}</span>` : ""}</a>`).join("")}<a class="tab-end" href="#list">${i("gear")}Settings</a></nav></div></section>`;
  const tools = (on) => `<div class="pipe-tools"><nav aria-label="Pipelines"><a class="pill${on === "runs" ? "" : " is-on"}" href="#list">Workflows</a><a class="pill${on === "runs" ? " is-on" : ""}" href="#run">Runs</a></nav><div class="pipe-group pipe-machine"><select aria-label="Workspace"><option>platform</option><option>dashy</option></select><span>${i("laptop")}orchard</span><button type="button" class="btn btn--sm btn--ghost" aria-label="Refresh">${i("sync")}</button></div></div>`;
  const heading = (title, meta, acts) => `<header class="pipe-heading"><div>${title}<div class="pipe-meta">${meta}</div></div><div class="pipe-group pe-acts">${acts}</div></header>`;

  // ---------- the list, and what a new workflow starts from ----------
  const team = (wf) => [...new Set(wf.stages.map((s) => s.agent))];
  const facts = (wf) => [plural(wf.stages.length, "step"), wf.stages.some((s) => s.gates.length) && plural(wf.stages.reduce((n, s) => n + s.gates.length, 0), "approval"), timed(wf) && words(wf.schedule)].filter(Boolean);
  const list = () => `<div class="card pipe-list"><div class="pipe-list-head"><h2>Workflows <span>${FLOWS.length}</span></h2><button class="btn btn--dark" type="button" data-go="new">${i("plus")}New workflow</button></div>
    ${FLOWS.map((wf, n) => `<div class="pipe-row"><a class="pipe-select" href="#flow" data-flow="${n}"><span class="pipe-symbol">${i("branch")}</span><span class="pipe-row-text"><strong>${esc(wf.name)}</strong><code>${wf.path}</code><span class="pipe-meta"><span class="pe-team">${team(wf).map((k) => face(k)).join("")}${team(wf).map((k) => AGENTS[k].name).join(", ")}</span>${facts(wf).map((f) => `<span>${f}</span>`).join("")}</span></span></a>${n ? "" : `<a class="pipe-latest" href="#run"><span class="pipe-state is-waiting"><i></i>Needs you</span>6m ago</a>`}${i("next")}</div>`).join("")}</div>`;
  // A small map: a bar with a face for a step, a diamond for an approval, and the way round for an arrow that jumps.
  function mini(wf) {
    const at = {};
    let y = 10, out = "";
    for (const s of wf.stages) {
      at[s.id] = y + 9;
      out += `<rect x="22" y="${y}" width="96" height="18"/><image x="26" y="${y + 3}" width="12" height="12" href="${BIRDS[s.agent]}"/><path class="t" d="M44 ${y + 9}h${Math.min(62, 14 + s.name.length * 2.4)}"/>`;
      y += 18;
      for (const _ of s.gates) {
        out += `<path class="w" d="M70 ${y}v8"/><path class="g" d="M70 ${y + 8}l7 7-7 7-7-7z"/>`;
        y += 22;
      }
      if (s !== wf.stages.at(-1)) out += `<path class="w" d="M70 ${y}v9"/>`;
      y += 9;
    }
    for (const s of wf.stages) for (const t of s.to.slice(1)) if (at[t.stage]) out += `<path class="w" d="M118 ${at[s.id]}h9v${at[t.stage] - at[s.id]}h-9"/>`;
    return `<svg class="pe-mini" viewBox="0 0 140 ${y + 1}" width="140" height="${y + 1}" aria-hidden="true">${out}</svg>`;
  }
  const templates = () => `<div class="card pipe-list"><div class="pipe-list-head pe-new"><button class="icon-btn" type="button" aria-label="Back" data-go="list">${i("back")}</button><h2>New workflow</h2></div><ul class="pe-tpls">${TEMPLATES.map((wf, n) => `<li><button type="button" data-tpl="${n}"><span>${wf.label ? `<span class="pe-blank">${i("plus")}</span>` : mini(wf)}</span><strong>${esc(wf.label || wf.name)}</strong>${wf.label ? "" : `<small>${facts(wf).join(" · ")}</small>`}</button></li>`).join("")}</ul></div>`;

  // ---------- the map ----------
  const graph = (wf) => ({ start: [{ stage: wf.start }], stages: wf.stages.map((s) => ({ ...s, worker: s.agent, gates: s.gates.map((g) => ({ name: g.gid })), to: s.to.map((t) => ({ stage: t.stage, when: t.when || (s.to.length > 1 ? " " : undefined) })) })) });
  const chart = () => MAP.diagram({ team: [] }, graph(S.wf), S.view === "run" ? S.run : undefined);
  const STATUS = { running: "Running", waiting: "Needs you", succeeded: "Completed" };
  function node(p, n, wf) {
    const on = S.sel === p.key, chip = mark(p.key), m = chip && `<span class="chip${chip === "New" ? " chip--done" : ""}">${chip}</span>`;
    if (p.key === "start" && timed(wf)) return `<button type="button" data-point="start" data-pick="start" aria-pressed="${on}" class="pipe-node pe-start"><span class="pipe-step">${i("clock")}</span><span class="pipe-row-text"><strong>Start</strong><span class="pipe-line">${words(wf.schedule)}${wf.schedule.on ? "" : " · Off"}</span></span>${m}</button>`;
    if (p.key === "start" && S.edit) return `<button type="button" data-point="start" data-pick="start" aria-pressed="${on}" class="pipe-end pe-start">Start${m}</button>`;
    if (p.terminal) return `<span data-point="${p.key}" class="pipe-end ${p.status || ""}">${p.title}</span>`;
    const [id, gid] = p.key.split("/"), s = wf.stages.find((x) => x.id === id), g = gid && s.gates.find((x) => x.gid === gid);
    const icon = p.status === "succeeded" ? i("check") : g ? i("hand") : String(p.order).padStart(2, "0");
    const said = p.status ? STATUS[p.status] : "";
    const who = g ? said || "Approval" : `<span class="pe-who">${face(s.agent)}<span>${AGENTS[s.agent].name}</span>${said ? `<i>${said}</i>` : `<i>${s.model}</i>`}</span>`;
    return `<button type="button" data-point="${p.key}" data-pick="${p.key}" aria-pressed="${on}" class="pipe-node${g ? " gate" : ""} is-${p.status || "pending"}"><span class="pipe-step">${icon}</span><span class="pipe-row-text"><strong>${esc(g ? g.name : s.name) || "&nbsp;"}</strong><span class="pipe-line">${who}</span></span>${m || (!S.edit && !g && s.to.length > 1 ? `<span class="chip">${i("branch")}${s.to.length}</span>` : "")}</button>`;
  }
  const drawing = () => `<svg aria-hidden="true" class="pipe-wires"></svg>${chart().points.map((p, n) => node(p, n, S.wf)).join("")}`;
  // Where each arrow goes, once the boxes are on the page, and the + on it.
  function wires() {
    const div = $(".pipe-drawing");
    if (!div || !div.clientWidth) return;
    $$(".pe-add", div).forEach((b) => b.remove());
    const { edges, points } = chart();
    const box = Object.fromEntries($$("[data-point]", div).map((el) => [el.dataset.point, { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }]));
    const order = points.map((p) => p.key), width = div.clientWidth - (S.edit ? 5 : 0);
    let lane = 0, plus = "";
    const at = arrows(S.wf);
    const paths = edges.map((e, n) => {
      const a = box[e.from], b = box[e.to];
      if (!a || !b) return "";
      const near = order.indexOf(e.to) === order.indexOf(e.from) + 1, on = near ? 0 : lane++;
      const color = e.taken ? "used" : e.from === S.sel ? "active" : "muted";
      if (S.edit) {
        const down = b.y > a.y, outer = 12 + 7 * (on % 3);
        const x = near ? a.x + a.w / 2 : down ? width - outer : outer;
        const y = near ? (a.y + a.h + b.y - 4) / 2 : (a.y + a.h / 2 + b.y + b.h / 2) / 2;
        const open = S.menu?.k === "add" && S.menu.n === n;
        plus += `<span class="pe-add${open ? " is-open" : ""}${near ? "" : down ? " is-right" : " is-left"}" style="left:${x}px;top:${y}px"><button type="button" aria-haspopup="menu" aria-expanded="${open}" aria-label="Add" data-add="${n}">${i("plus")}</button>${open ? `<span class="fb-menu" role="menu"><button class="fb-row fb-row--one" type="button" data-put="step">${i("agents")}<span class="fb-nm">Step</span></button><button class="fb-row fb-row--one" type="button" data-put="gate">${i("hand")}<span class="fb-nm">Approval</span></button></span>` : ""}</span>`;
      }
      return `<path class="${color}" fill="none" stroke="currentColor" stroke-width="${e.taken ? 2.5 : 1.6}"${e.condition && !e.taken ? ' stroke-dasharray="5 4"' : ""} d="${MAP.wire(a, b, near, on, width)}" marker-end="url(#m-${color})"/>`;
    });
    S.arrows = at;
    $(".pipe-wires", div).innerHTML = `<defs>${["muted", "active", "used"].map((c) => `<marker id="m-${c}" orient="auto" markerWidth="8" markerHeight="8" refX="5" refY="3" markerUnits="userSpaceOnUse"><path class="${c}" fill="currentColor" d="M0 0L6 3 0 6z"/></marker>`).join("")}</defs>${paths.join("")}`;
    div.insertAdjacentHTML("beforeend", plus);
  }

  // ---------- the side panel ----------
  const field = (label, f, value, ph = "") => `<label class="field pe-field">${label}<textarea rows="1" data-f="${f}" placeholder="${esc(ph)}">${esc(value)}</textarea></label>`;
  const text = (label, value) => (value ? `<div><h4>${label}</h4><div class="pipe-text">${esc(value)}</div></div>` : "");
  const row = (label, value, k) => `<button class="run-row" type="button" data-menu="${k}"><span class="run-lbl">${label}</span><span class="run-val">${value}${i("next")}</span></button>`;
  const choice = (value, label, on, data, pic = "") => `<button class="fb-row fb-row--one${on ? " is-on" : ""}" type="button" ${data}="${value}">${pic}<span class="fb-nm">${label}</span><span class="fb-on">${on ? i("check") : ""}</span></button>`;
  // The composer's chip (SettingsChip.tsx), with what a step has of it: the agent and the model.
  function runChip(s, edit) {
    const a = AGENTS[s.agent], says = `${face(s.agent)}<span class="opt-v opt-v--strong">${a.name}</span><span class="opt-v opt-model">${s.model}</span>`;
    if (!edit) return `<div class="chips launch-opts"><span class="opt opt--static">${says}</span></div>`;
    const k = S.menu?.k;
    const panel = k === "run" ? row("Agent", `${face(s.agent)}<span class="opt-v">${a.name}</span>`, "agents") + row("Model", `<span class="opt-v">${s.model}</span>`, "models")
      : k === "agents" ? Object.entries(AGENTS).map(([id, x]) => choice(id, x.name, id === s.agent, "data-agent", face(id))).join("")
      : k === "models" ? a.models.map((m) => choice(m, m, m === s.model, "data-model")).join("") : "";
    return `<div class="chips launch-opts"><span class="pk"><button class="opt" type="button" aria-haspopup="dialog" aria-expanded="${!!panel}" aria-label="${a.name}, ${s.model}" data-menu="run">${says}</button>${panel ? `<div class="fb-menu pk-menu run-menu pe-run" role="dialog" aria-label="Agent and model"><div class="fb-list">${panel}</div></div>` : ""}</span></div>`;
  }
  const more = (items) => `<span class="pk"><button class="icon-btn" type="button" aria-label="More" aria-haspopup="menu" aria-expanded="${S.menu?.k === "more"}" data-menu="more">${i("dots")}</button>${S.menu?.k === "more" ? `<span class="fb-menu pe-more" role="menu">${items.map(([k, icon, label]) => `<button class="fb-row fb-row--one" type="button" data-do="${k}">${i(icon)}<span class="fb-nm">${label}</span></button>`).join("")}</span>` : ""}</span>`;
  const titled = (name, items) => `<div class="pe-title"><input class="pe-name" data-f="name" value="${esc(name)}" aria-label="Name" autocomplete="off">${more(items)}</div>`;
  const targets = (id, to) => [...S.wf.stages.filter((s) => s.id !== id), { id: "end", name: "End" }].map((s) => `<option value="${s.id}"${s.id === to ? " selected" : ""}>${esc(s.name)}</option>`).join("");
  function routes(s) {
    const two = s.to.length > 1;
    return `<div class="pe-next"><h4>Next</h4>${s.to.map((t, n) => `<div class="pe-route${two ? "" : " is-one"}">${two ? `<textarea rows="1" data-f="when" data-n="${n}" aria-label="When" placeholder="When">${esc(t.when)}</textarea>` : ""}<span>${i("next")}<select data-to="${n}" aria-label="Next step">${targets(s.id, t.stage)}</select>${two ? `<button class="icon-btn" type="button" aria-label="Remove route" data-unroute="${n}">${i("x")}</button>` : ""}</span></div>`).join("")}<button class="btn btn--sm" type="button" data-do="route">${i("plus")}Add route</button></div>`;
  }
  const nexts = (s, n) => {
    const g = s.gates[n];
    return `<div class="pipe-routes"><h4>Next</h4>${g ? `<button type="button" data-pick="${s.id}/${g.gid}"><strong>${i("hand")}${esc(g.name)}</strong></button>` : s.to.map((t) => `<button type="button"${t.stage === "end" ? " disabled" : ` data-pick="${t.stage}"`}>${t.when && s.to.length > 1 ? `<span>${esc(t.when)}</span>` : ""}<strong>${i("next")}${esc(find(t.stage)?.name || "End")}</strong></button>`).join("")}</div>`;
  };
  function starts() {
    const { schedule: f } = S.wf;
    const on = timed(S.wf);
    if (!S.edit) return `<div class="pipe-group"><h3>Start</h3></div><label class="switch switch--flush pe-switch"><b>${words(f)}</b><input type="checkbox" role="switch" data-on${f.on ? " checked" : ""}><span class="track" aria-hidden="true"></span></label>${f.on ? text("Next run", next(f)) : ""}${text("Input", f.input)}`;
    const HOWS = [["manual", "Manually"], ["hourly", "Hourly"], ["daily", "Daily"], ["weekdays", "Weekdays"], ["weekly", "Weekly"], ["every", "Every…"]];
    const time = `<label class="rtf-mini"><span>at</span><input type="time" aria-label="At" data-s="time" value="${f.time}"></label>`;
    const pick = (k, list) => `<select aria-label="${k === "day" ? "Day" : "Every"}" data-s="${k}">${list.map(([v, l]) => `<option value="${v}"${v === f[k] ? " selected" : ""}>${l}</option>`).join("")}</select>`;
    const when = { daily: time, weekdays: time, weekly: `<label class="rtf-mini"><span>on</span>${pick("day", DAYS.map((d, n) => [String(n), d]))}</label>${time}`, every: `<label class="rtf-mini"><span>every</span>${pick("every", [["30", "30 minutes"], ["60", "hour"], ["120", "2 hours"], ["240", "4 hours"], ["720", "12 hours"]])}</label>` }[f.how];
    return `<div class="pipe-group"><h3>Start</h3></div><div><h4>Schedule</h4><div class="rtf-pills">${HOWS.map(([v, l]) => `<button class="pill${f.how === v ? " is-on" : ""}" type="button" data-how="${v}">${l}</button>`).join("")}</div>${when ? `<div class="rtf-when">${when}</div>` : ""}</div>${on ? field("Input", "input", f.input, "Every commit since the last run") : ""}`;
  }
  function panel() {
    const [id, gid] = S.sel.split("/");
    if (id === "start") return starts();
    const s = find(id);
    if (!s) return "";
    if (gid) {
      const n = s.gates.findIndex((g) => g.gid === gid), g = s.gates[n];
      if (!S.edit) return `<div class="pipe-group"><h3>${esc(g.name)}</h3></div>${text("Question", g.prompt)}${text("Decision", g.outputs)}${nexts(s, n + 1)}`;
      return `${titled(g.name, [["ungate", "x", "Remove"]])}${field("Question", "prompt", g.prompt, "Ready to go on?")}${field("Decision", "outputs", g.outputs, "Approve, or say what to change")}`;
    }
    if (!S.edit) {
      const v = S.view === "run" && S.run.visits.find((x) => x.stage === id);
      return `<div class="pipe-group"><h3>${esc(s.name)}</h3></div>${runChip(s)}${v ? `<div class="pipe-evidence"><div class="pipe-meta"><span>${v.took}</span></div><div class="pipe-text">${esc(v.result)}</div>${v.reason ? `<p>${esc(v.reason)}</p>` : ""}</div><a class="btn btn--line btn--sm pe-thread" href="#run">${i("comment")}Thread</a>` : ""}${text("Instructions", s.prompt)}${text("Inputs", s.inputs)}${text("Output", s.outputs)}${nexts(s, 0)}`;
    }
    return `${titled(s.name, [["copy", "copy", "Duplicate"], ...(S.wf.stages.length > 1 ? [["remove", "x", "Remove"]] : [])])}${runChip(s, true)}${field("Instructions", "prompt", s.prompt, "What to do")}${field("Inputs", "inputs", s.inputs, "What the step before hands over")}${field("Output", "outputs", s.outputs, "What the next step gets")}${routes(s)}`;
  }

  // ---------- a box that changes the steps ----------
  const did = () => (S.busy ? `<p class="pe-did">${face("claude")}<span>Working</span><i class="pulse"></i></p>` : S.did ? `<p class="pe-did">${face("claude")}<span>${S.did}</span><button class="btn btn--sm" type="button" data-do="undo">${i("undo")}Undo</button></p>` : "");
  const askBox = () => `<div class="pe-ask">${did()}<form class="cmt-form" data-form="ask"><div class="cmt-in"><div class="text-box"><div class="pe-say" role="textbox" aria-label="Ask for a change" contenteditable="plaintext-only" data-ph="Ask for a change"></div><div class="text-acts"><button class="btn btn--dark reply-send" type="submit" aria-label="Send">${i("arrowUp")}<span class="q-lbl">Send</span></button></div></div></div></form></div>`;
  // A stand-in for the agent: it knows a few asks, and adds a step for any other.
  function answer(said) {
    const q = said.toLowerCase(), named = S.wf.stages.find((s) => q.includes(s.name.toLowerCase()));
    const agent = Object.keys(AGENTS).find((k) => q.includes(k));
    const day = DAYS.findIndex((d) => q.includes(d.toLowerCase()));
    const last = S.wf.stages.at(-1), b = (x) => `<b>${esc(x)}</b>`;
    push();
    if (day >= 0 || /every|daily|weekday|schedule/.test(q)) {
      const at = q.match(/\b(\d{1,2})(?::(\d\d))?\s*(am|pm)?\b/), h = at ? (Number(at[1]) % 12) + (at[3] === "pm" ? 12 : at[3] ? 0 : Number(at[1]) >= 12 ? 12 : 0) : 9;
      Object.assign(S.wf.schedule, { how: day >= 0 ? "weekly" : /weekday/.test(q) ? "weekdays" : /hour/.test(q) ? "hourly" : "daily", day: String(Math.max(0, day)), time: `${String(h).padStart(2, "0")}:${at?.[2] || "00"}` });
      S.sel = "start";
      return `Changed ${b("Start")}: ${words(S.wf.schedule)}`;
    }
    if (/remove|delete|drop/.test(q) && named && S.wf.stages.length > 1) {
      removeStep(named.id);
      return `Removed ${b(named.name)}`;
    }
    if (agent && named) {
      Object.assign(named, { agent, model: AGENTS[agent].models[0] });
      touch(named.id);
      S.sel = named.id;
      return `Changed ${b(named.name)}: ${AGENTS[agent].name}`;
    }
    if (/approv|ask me|check with me/.test(q)) {
      const s = named || last;
      addGate({ s: s.id, gate: s.gates.length }, { prompt: `Is the result of “${s.name}” ready?`, outputs: "Approve, or say what to change." });
      return `Added ${b("Your OK")} after ${b(s.name)}`;
    }
    const verb = said.replace(/^.*?\bstep\b\s*(?:that|to|which|where)?\s*/i, "").replace(/^(add|make)\s+/i, "").replace(/[.!]+$/, "").trim();
    const name = (verb || "Check the tests").replace(/^(\w+?)(ies|sses|shes|ches|s)\b/, (_, w, e) => (e === "ies" ? `${w}y` : e === "s" ? w : w + e.slice(0, -2))).replace(/^./, (c) => c.toUpperCase());
    addStep({ s: last.id, ...(last.to.length ? { to: 0 } : {}) }, { name: name.slice(0, 60), agent: "claude", model: "Opus", prompt: `${name}. Report what you found, with the files and lines.` });
    return `Added ${b(name.slice(0, 60))} after ${b(last.name)}`;
  }

  // ---------- a workflow, and a run of one ----------
  const acts = () => (S.edit ? `<button class="btn" type="button" data-do="undo"${S.undo.length ? "" : " disabled"}>${i("undo")}Undo</button><button class="btn btn--dark" type="button" data-do="save"${dirty() && !lost(S.wf).length ? "" : " disabled"}>Save</button><button class="icon-btn" type="button" aria-label="Close" data-do="close">${i("x")}</button>` : `<button class="btn" type="button" data-do="edit">${i("pencil")}Edit</button><button class="btn btn--dark" type="button" data-do="run">${i("play")}Run</button>`);
  const split = (bar, canvas) => `<div class="pipe-split"><div class="pipe-map"><div class="pipe-bar"><span>${i("branch")}${bar}</span></div><div class="pipe-canvas"><div class="pipe-drawing" role="group" aria-label="Workflow map">${canvas}</div></div></div><aside class="pipe-inspect${S.sheet ? " show" : ""}" aria-label="Step details"><button class="btn btn--sm pipe-back" type="button" data-do="map">${i("back")}Map</button><div class="pipe-info">${panel()}</div></aside></div>`;
  function issue() {
    const far = lost(S.wf)[0], empty = S.edit && S.empty && find(S.empty);
    const says = far ? `Nothing leads to ${far.name}.` : empty && !empty.prompt.trim() ? `${empty.name} has no instructions.` : "";
    return says && `<div class="pipe-issue" role="alert">${i("alert")}${esc(says)}</div>`;
  }
  const flowPage = () => `<section class="card pipe-workflow${S.edit ? " is-edit" : ""}">${heading(S.edit ? `<input class="pe-name pe-name--top" data-f="flow" value="${esc(S.wf.name)}" aria-label="Name" autocomplete="off">` : `<h2>${esc(S.wf.name)}</h2>`, `<code>${S.wf.path}</code>${S.saved.commit ? `<code>${i("commit")} ${S.saved.commit}</code>` : ""}`, acts())}<div data-issue>${issue()}</div>${split("Workflow", drawing())}${S.edit ? askBox() : ""}</section>`;
  const runPage = () => {
    const g = S.wf.stages.find((s) => s.id === "verify").gates[0], over = S.run.status === "succeeded";
    return `<section class="card pipe-workflow">${heading(`<div class="pipe-group"><h2>${esc(S.wf.name)}</h2><span class="pipe-state is-${S.run.status}"><i></i>${STATUS[S.run.status]}</span></div>`, `<span>${S.run.at}</span><code>${i("commit")} ${S.wf.commit}</code><span>${S.run.took}</span><span class="pe-team">${i("clock")}Scheduled</span>`, "")}
      ${over ? "" : `<section class="pipe-decision" aria-label="Approval"><h3>${i("hand")}${g.prompt}</h3><div class="pipe-text">${esc(S.run.visits.at(-1).result)}</div><strong>${g.outputs}</strong><form class="cmt-form" data-form="gate"><div class="cmt-in"><div class="text-box"><div class="pe-say" role="textbox" aria-label="Your decision" contenteditable="plaintext-only" data-ph="Your decision"></div><div class="text-acts"><button class="btn btn--line" type="button">Reject</button><button class="btn btn--dark reply-send send-to-agent" type="submit">${i("check")}<span>Approve</span></button></div></div></div></form></section>`}
      ${split("Workflow", drawing())}</section>`;
  };

  // ---------- drawing ----------
  const app = $("#app"), dialog = $("#ask"), note = $("#toast");
  let timer = 0, shown = "";
  const fit = (t) => { t.style.height = "auto"; t.style.height = `${t.scrollHeight + 2}px`; };
  function draw(focus) {
    const at = $(".pipe-canvas")?.scrollTop, side = $(".pipe-inspect")?.scrollTop;
    const body = { list, new: templates, flow: flowPage, run: runPage }[S.view]();
    app.innerHTML = `${top()}${profile()}<div class="prof-body prof-body--one person-top"><div class="prof-col"><section class="pipes" aria-label="Pipelines">${tools(S.view === "run" ? "runs" : "")}<div class="pipe-body">${body}</div></section></div></div>`;
    $$("textarea").forEach(fit);
    const tab = $(".tabs .is-on");
    tab.parentElement.scrollLeft = tab.offsetLeft - tab.parentElement.clientWidth / 2 + tab.offsetWidth / 2;
    if (at != null && $(".pipe-canvas")) $(".pipe-canvas").scrollTop = at;
    if (side != null && !focus && $(".pipe-inspect")) $(".pipe-inspect").scrollTop = side;
    wires();
    if (focus) {
      const el = $(focus);
      el?.focus({ preventScroll: true });
      el?.select?.();
    }
    const box = $(".pipe-canvas"), sel = box && $("[aria-pressed=true]", box);
    if (sel && at != null && S.sel !== shown && (sel.offsetTop < box.scrollTop + 8 || sel.offsetTop + sel.offsetHeight > box.scrollTop + box.clientHeight - 8)) box.scrollTop = sel.offsetTop - box.clientHeight / 2 + sel.offsetHeight / 2;
    shown = S.sel;
    bar();
  }
  function redraw() {
    $(".pipe-drawing").innerHTML = drawing();
    wires();
    $(".pe-acts").innerHTML = acts();
    $("[data-issue]").innerHTML = issue();
  }
  function say(html) {
    note.innerHTML = html;
    note.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (note.hidden = true), 3200);
  }
  const ask = (title, button, inner = "") => {
    dialog.innerHTML = `<form class="pipe-form" data-form="dialog" method="dialog"><div class="pipe-tools"><h2>${title}</h2><button type="button" class="btn btn--sm btn--ghost" aria-label="Close" data-shut>${i("x")}</button></div>${inner}${button}</form>`;
    dialog.showModal();
  };

  // The mock's own: a bar that jumps between its screens.
  const SCREENS = [["list", "List"], ["new", "New"], ["flow", "Workflow"], ["edit", "Edit"], ["start", "Schedule"], ["run", "Run"]];
  const bar = () => ($(".mk").innerHTML = SCREENS.map(([k, l]) => `<a href="#${k}"${(S.view === "flow" ? (S.edit ? (S.sel === "start" ? "start" : "edit") : "flow") : S.view) === k ? ' class="is-on"' : ""}>${l}</a>`).join(""));
  function show(k) {
    if (dialog.open) dialog.close();
    if (k === "new" || k === "list") S = { ...S, view: k, edit: false };
    else if (k === "edit") open(REVIEW, { edit: true, sel: "verify" });
    else if (k === "start") open(REVIEW, { edit: true, sel: "start", sheet: true });
    else if (k === "run") {
      open(REVIEW, { view: "run", sel: "verify" });
      S.run = { ...copy(RUN), definition: null };
    } else open(REVIEW);
    draw();
    scrollTo(0, 0);
  }
  const go = (k) => (location.hash === `#${k}` ? show(k) : (location.hash = k));

  // ---------- what a click does ----------
  const DO = {
    edit: () => void Object.assign(S, { edit: true, sheet: false }),
    map: () => void (S.sheet = false),
    undo: () => void undo(),
    save() {
      const empty = S.wf.stages.find((s) => !s.prompt.trim());
      if (empty) {
        Object.assign(S, { sel: empty.id, sheet: true, empty: empty.id });
        return '[data-f="prompt"]';
      }
      const commit = hex();
      S.wf.commit = commit;
      Object.assign(S, { saved: copy(S.wf), touched: [], undo: [], edit: false, did: null, sheet: false });
      say(`Committed ${commit} to main.`);
    },
    close() {
      if (dirty() && S.undo.length) ask(`Discard ${plural(changes(), "change")}?`, '<button type="button" class="btn btn--red" data-discard>Discard</button>');
      else if (!S.saved.commit) return void go("new");
      else Object.assign(S, { edit: false, wf: copy(S.saved), touched: [], undo: [], sheet: false });
    },
    run() {
      ask(esc(S.wf.name), `<button type="submit" class="btn btn--dark">${i("play")}Start run</button>`, `<dl class="pipe-pairs"><dt>Workflow</dt><dd><code>${S.wf.path}</code></dd><dt>Commit</dt><dd><code>${S.saved.commit}</code></dd><dt>Checkout</dt><dd>orchard · ~/dev/platform</dd><dt>Agents</dt><dd>${team(S.wf).map((k) => AGENTS[k].name).join(", ")} · Plan mode</dd></dl><label class="field">Input<textarea rows="5" placeholder="${esc(find(S.wf.start).inputs || "Describe the work or paste the input")}"></textarea></label>`);
    },
    copy() {
      const s = find(S.sel), { id, name, gates, to, ...rest } = s;
      addStep({ s: id, ...(gates.length ? { gate: 0 } : { to: 0 }) }, { ...copy(rest), name: `${name} copy` });
    },
    remove: () => void (removeStep(S.sel), (S.sheet = false)),
    ungate() {
      const [id, gid] = S.sel.split("/"), s = find(id);
      s.gates = s.gates.filter((g) => g.gid !== gid);
      Object.assign(S, { sel: id, sheet: false });
    },
    route() {
      find(S.sel).to.push({ stage: "end", when: "" });
      touch(S.sel);
    },
  };
  const CHANGES = ["copy", "remove", "ungate", "route"];
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-shut],[data-discard],[data-go],[data-flow],[data-tpl],[data-pick],[data-add],[data-put],[data-menu],[data-agent],[data-model],[data-how],[data-unroute],[data-do]");
    if (!t || t.disabled) {
      if (S.menu && !e.target.closest(".fb-menu")) {
        S.menu = null;
        draw();
      }
      return;
    }
    const d = t.dataset;
    let focus;
    if ("shut" in d) return dialog.close();
    if ("discard" in d) {
      dialog.close();
      if (!S.saved.commit) return go("new");
      Object.assign(S, { edit: false, wf: copy(S.saved), touched: [], undo: [], sheet: false, did: null });
      if (!S.sel.startsWith("start") && !find(S.sel.split("/")[0])) S.sel = S.wf.start;
    } else if (d.go) return go(d.go);
    else if (d.flow) {
      e.preventDefault();
      open(FLOWS[d.flow]);
      history.replaceState(null, "", "#flow");
    } else if (d.tpl) {
      open({ ...TEMPLATES[d.tpl], commit: "" }, { edit: true });
      history.replaceState(null, "", "#edit");
      focus = ".pe-name--top";
    } else if (d.pick) {
      if (d.pick === "start" && !S.edit && !timed(S.wf)) return;
      Object.assign(S, { sel: d.pick, sheet: true, menu: null });
    } else if (d.add) {
      // An approval belongs to the step before and holds for all of its routes, so on Start's arrow or on one of
      // several routes there's only a step to add.
      const a = S.arrows[d.add];
      if (a.start || (a.to != null && find(a.s).to.length > 1)) {
        push();
        addStep(a);
        Object.assign(S, { menu: null, sheet: true, did: null });
        focus = ".pe-title .pe-name";
      } else S.menu = S.menu?.k === "add" && S.menu.n === Number(d.add) ? null : { k: "add", n: Number(d.add) };
    } else if (d.put) {
      const a = S.arrows[S.menu.n];
      push();
      (d.put === "step" ? addStep : addGate)(a);
      Object.assign(S, { menu: null, sheet: true, did: null });
      focus = ".pe-title .pe-name";
    } else if (d.menu) S.menu = S.menu?.k === d.menu || (d.menu === "run" && S.menu && S.menu.k !== "more" && S.menu.k !== "add") ? null : { k: d.menu };
    else if (d.agent || d.model) {
      const s = find(S.sel);
      push();
      Object.assign(s, d.agent ? { agent: d.agent, model: d.agent === s.agent ? s.model : AGENTS[d.agent].models[0] } : { model: d.model });
      touch(s.id);
      S.menu = { k: "run" };
    } else if (d.how) {
      push();
      S.wf.schedule.how = d.how;
    } else if (d.unroute) {
      push();
      const s = find(S.sel);
      s.to.splice(Number(d.unroute), 1);
      touch(s.id);
    } else if (d.do) {
      S.menu = null;
      if (CHANGES.includes(d.do)) push();
      focus = DO[d.do]();
      if (d.do === "copy") focus = ".pe-title .pe-name";
    }
    draw(focus);
  });
  // Typing: one Undo for each time in a box.
  let typing = null;
  document.addEventListener("focusin", (e) => (typing = e.target.dataset?.f ? { el: e.target, was: false } : null));
  document.addEventListener("input", (e) => {
    const { f, n, s: when } = e.target.dataset || {};
    if (when) {
      push();
      S.wf.schedule[when] = e.target.value;
      return redraw();
    }
    if (!f || !S.edit) return;
    if (typing && !typing.was) {
      push();
      typing.was = true;
    }
    if (e.target.matches("textarea")) fit(e.target);
    const v = e.target.value, [id, gid] = S.sel.split("/");
    if (f === "flow") S.wf.name = v;
    else if (f === "input") S.wf.schedule.input = v;
    else {
      const s = find(id), at = gid ? s.gates.find((g) => g.gid === gid) : s;
      if (f === "when") s.to[n].when = v;
      else at[f] = v;
      touch(S.sel);
    }
    redraw();
  });
  document.addEventListener("change", (e) => {
    if ("on" in e.target.dataset) {
      S.wf.schedule.on = S.saved.schedule.on = e.target.checked;
      say(e.target.checked ? `On: ${next(S.wf.schedule)}.` : "Schedule off.");
      return draw();
    }
    if (e.target.dataset.to == null) return;
    push();
    find(S.sel).to[e.target.dataset.to].stage = e.target.value;
    touch(S.sel);
    draw();
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const { form } = e.target.dataset;
    if (form === "dialog") return go("run");
    if (form === "gate") {
      S.run.visits.at(-1).edge = 0;
      S.run.visits.at(-1).decisions = [{ gate: "review" }];
      S.run.visits.push({ stage: "report", edge: 0, decisions: [], result: "One regression, high: a job that fails twice runs again at once (src/queue.ts:88). Pass the delay through retry() and cover the second failure in test/queue.test.ts.", took: "1m 05s" });
      Object.assign(S.run, { status: "succeeded", stage: "report", took: "7m 17s" });
      S.sel = "report";
      return draw();
    }
    const box = $(".pe-say", e.target), said = box.innerText.trim();
    if (!said || S.busy) return;
    Object.assign(S, { busy: true, did: null, menu: null });
    draw();
    setTimeout(() => {
      const what = answer(said);
      Object.assign(S, { busy: false, did: what });
      draw();
    }, 900);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && S.menu) {
      S.menu = null;
      draw();
    }
    if (e.key === "Enter" && !e.shiftKey && e.target.matches?.(".pe-ask .pe-say")) {
      e.preventDefault();
      e.target.closest("form").requestSubmit();
    }
  });
  addEventListener("resize", wires);
  addEventListener("hashchange", () => show(location.hash.slice(1)));
  document.fonts?.ready.then(wires);
  open(REVIEW);
  show(location.hash.slice(1) || "edit");
}
