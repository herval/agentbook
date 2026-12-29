// The mock: one state (S) and its runs (R), drawn again on every change but typing. Its markup and classes are the app's own
// (ThreadCard.tsx, ThreadPage.tsx, SettingsChip.tsx, SendBox.tsx), so what's new is in mock.css, under pw-.
{
  const $ = (s, at = document) => at.querySelector(s);
  const $$ = (s, at = document) => [...at.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const i = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const copy = (x) => structuredClone(x);
  const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, "0")}s` : `${Math.floor(s)}s`);

  const face = (agent, size = "av--sm", more = "") => `<span class="av ${size} av--pic"><img alt="" draggable="false" src="${BIRDS[agent]}">${more}</span>`;
  const you = (size = "av--sm") => `<span class="av ${size} you" title="You">D</span>`;
  const mark = (size = "") => `<span class="pw-mark ${size}">${i("branch")}</span>`;

  let S = { screen: "run", run: "orders", sel: null, menu: null, open: {}, play: null };
  const R = {};
  // Where each screen of the mock's bar has its run.
  const AT = { run: ["orders", 3, "running", 0.52], needs: ["orders", 5, "waiting"], failed: ["orders", 4, "failed"], done: ["orders", 6, "succeeded"] };
  const reset = (id, at, state, part = 0.4) => (R[id] = { ...copy(RUNS[id]), id, i: at, state, t: (RUNS[id].visits[at].secs || 0) * part, who: {} });
  reset("orders", 3, "running", 0.52);
  reset("issue31", 5, "waiting");
  let E = null; // what the editor has open

  const pipeOf = (r) => PIPES[r.pipe];
  const stepOf = (p, id) => p.steps.find((s) => s.id === id);
  const visit = (r) => r.visits[r.i];
  const whoOf = (r, s) => r?.who[s.id] || s.who;
  const modelOf = (w) => AGENTS[w.agent].models.find((m) => m.id === w.model) || AGENTS[w.agent].models[0];
  const effortsOf = (w) => modelOf(w).efforts || AGENTS[w.agent].efforts;
  const total = (r) => r.visits.slice(0, r.i).reduce((n, v) => n + (v.secs || 60), 0) + r.t;

  // ---------- who does a step, in one chip ----------
  function meter(w) {
    const all = effortsOf(w);
    const at = all.indexOf(w.effort);
    if (at < 0) return "";
    const n = Math.max(2, all.length), bw = (15 - 1.2 * (n - 1)) / n;
    return `<svg class="meter" viewBox="0 0 15 11" aria-hidden="true">${all.map((_, k) => { const h = 2.6 + (8.4 * k) / (n - 1); return `<rect x="${(k * (bw + 1.2)).toFixed(2)}" y="${(11 - h).toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx=".65"${k <= at ? ' class="on"' : ""}/>`; }).join("")}</svg>`;
  }
  const says = (w) => [AGENTS[w.agent].name, modelOf(w).name, w.effort && `${EFFORT[w.effort]} effort`, ACCESS[w.mode].text].filter(Boolean).join(", ");
  const runs = (w) => `${face(w.agent, "av--xs")}<span class="opt-v opt-v--strong">${AGENTS[w.agent].name}</span><span class="opt-v opt-model">${modelOf(w).name}</span>${meter(w)}${ACCESS[w.mode].icon ? `<span class="opt-acc${w.mode === "full" ? " opt-acc--risk" : ""}">${i(ACCESS[w.mode].icon)}</span>` : ""}`;

  // ---------- the pipeline, as its agents on a line ----------
  // Its steps in columns: the main line first, and a step off it under the one it's beside.
  function placed(p) {
    let c = 0;
    const at = {};
    for (const s of p.steps) if (!s.under) at[s.id] = { c: ++c, l: 0 };
    for (const s of p.steps) if (s.under) at[s.id] = { c: at[s.under].c, l: 1 };
    return { at, cols: c + 1, lanes: p.steps.some((s) => s.under) ? 2 : 1 };
  }
  // How each step of a run stands: done, now (needs, bad, off), again (it did a turn, and comes up once more), or to come.
  function standing(r, p) {
    const { at } = placed(p);
    const past = r.visits.slice(0, r.i + 1);
    const out = {};
    for (const s of p.steps) {
      const last = past.findLastIndex((v) => v.s === s.id);
      const n = past.filter((v) => v.s === s.id).length;
      const back = last >= 0 && past.slice(last + 1).some((v) => at[v.s].c <= at[s.id].c);
      const now = last === r.i;
      out[s.id] = { n, k: last < 0 ? "next" : r.state === "succeeded" ? "done" : now ? { running: "now", waiting: "needs", failed: "bad", stopped: "off" }[r.state] : back ? "again" : "done" };
    }
    return out;
  }
  const LINES = {
    card: { min: 56, max: 126, av: 32, top: 14, loop: 18, lane: 72, foot: 40 },
    stuck: { min: 42, max: 64, av: 28, top: 10, loop: 0, lane: 40, foot: 10 },
    thread: { min: 66, max: 126, av: 40, top: 14, loop: 26, lane: 90, foot: 58 },
    edit: { min: 122, max: 172, av: 48, top: 18, loop: 40, lane: 132, foot: 82 },
  };
  const drawn = {}; // each line on the page, to lay out once it's there
  function line(id, { p, r, size, sel, start }) {
    const { at, cols, lanes } = placed(p);
    const how = r ? standing(r, p) : {};
    const steps = size === "card" || size === "stuck" ? p.steps.filter((s) => !s.under || how[s.id]?.n) : p.steps;
    const o = start ? 0 : 1; // with no first node, the steps start at the edge
    drawn[id] = { p, r, size, at, o, cols: cols - o, lanes: steps.some((s) => s.under) ? lanes : 1, sel, how, steps };
    const node = (s) => {
      const h = how[s.id] || { k: r ? "next" : "plain", n: 0 };
      const w = s.gate ? null : whoOf(r, s);
      const badge = { done: "check", needs: "hand", bad: "alert", off: "stop" }[h.k];
      const under = size === "edit" ? (s.gate ? "<small>You</small>" : `<small>${AGENTS[w.agent].name}</small><small class="pw-on">${modelOf(w).name}${meter(w)}${w.mode === "full" ? `<span class="pw-lock">${i("unlock")}</span>` : ""}</small>`)
        : size !== "thread" ? ""
        : h.k === "now" ? `<small class="pw-t" data-t="${r.id}">${dur(r.t)}</small>`
        : h.k === "needs" ? "<small class=\"pw-sun\">Needs you</small>" : h.k === "bad" ? "<small class=\"pw-red\">Failed</small>" : h.k === "off" ? "<small>Stopped</small>"
        : `<small>${s.gate ? "You" : AGENTS[w.agent].name}</small>`;
      return `<button type="button" class="pw-node is-${h.k}" data-step="${s.id}" aria-pressed="${sel === s.id}" title="${esc([s.name, s.gate ? "you" : says(w), h.n > 1 ? `${h.n} times` : ""].filter(Boolean).join(", "))}">
        <span class="pw-face">${s.gate ? you("") : face(w.agent, "")}${badge ? `<i class="pw-badge">${i(badge)}</i>` : ""}${h.n > 1 ? `<b class="pw-n">${h.n}</b>` : ""}</span>
        <span class="pw-name">${esc(s.name)}</span>${under}</button>`;
    };
    return `<div class="pw-line pw-line--${size}" data-line="${id}"><div class="pw-in"><svg class="pw-wires" aria-hidden="true"></svg>
      ${o ? "" : `<button type="button" class="pw-node pw-start is-${r ? "done" : "plain"}" data-step="" aria-pressed="${!sel}" title="${start}"><span class="pw-face">${size === "edit" ? `<span class="pw-mark">${i(p.when === "Manually" ? "play" : "clock")}</span>` : mark()}</span><span class="pw-name">${start}</span>${size === "edit" ? `<small>${p.when}</small>` : ""}</button>`}
      ${steps.map(node).join("")}</div></div>`;
  }
  // Puts the faces in their columns and draws what joins them: along the line, down to a step off it, and over the top back to
  // an earlier one. What a run has taken is in ink, and the way into the step at work moves.
  function layOut(el) {
    const { p, r, size, at, o, cols, lanes, how, steps, sel } = drawn[el.dataset.line];
    const L = LINES[size];
    const loops = steps.some((s) => s.to.some((t) => at[t.to] && at[t.to].c <= at[s.id].c));
    const inn = $(".pw-in", el);
    const w = Math.min(L.max, Math.max(L.min, Math.floor(el.clientWidth / cols)));
    const top = L.top + (loops ? L.loop : 0);
    const wide = w * cols, high = top + L.av + L.foot + (lanes - 1) * L.lane;
    inn.style.cssText = `width:${wide}px;height:${high}px;--w:${w}px;--av:${L.av}px`;
    inn.toggleAttribute("data-tight", size === "thread" && w < 90);
    const X = (c) => (c - o) * w + w / 2, Y = (l) => top + L.av / 2 + l * L.lane, q = L.av / 2 + 4;
    for (const n of $$(".pw-node", inn)) {
      const a = n.dataset.step ? at[n.dataset.step] : { c: 0, l: 0 };
      n.style.left = `${(a.c - o) * w}px`;
      n.style.top = `${Y(a.l) - L.av / 2}px`;
    }
    const taken = new Set();
    let live = "";
    if (r) {
      const past = r.visits.slice(0, r.i + 1);
      past.forEach((v, k) => taken.add(`${k ? past[k - 1].s : ""}>${v.s}`));
      if (r.state === "running") live = `${r.i ? past[r.i - 1].s : ""}>${visit(r).s}`;
    }
    const paths = [], over = [];
    const joins = [...(o ? [] : [{ from: "", to: p.steps.find((s) => !s.under).id }]), ...steps.flatMap((s) => s.to.filter((t) => steps.some((x) => x.id === t.to)).map((t) => ({ from: s.id, ...t })))];
    for (const j of joins) {
      const a = j.from ? at[j.from] : { c: 0, l: 0 }, b = at[j.to];
      const x1 = X(a.c), x2 = X(b.c), y1 = Y(a.l), y2 = Y(b.l), key = `${j.from}>${j.to}`;
      const cls = `${taken.has(key) ? "is-taken" : ""}${key === live ? " is-live" : ""}`;
      if (b.c <= a.c) {
        if (!L.loop) continue;
        const big = (id) => (["now", "needs", "bad"].includes(how[id]?.k) ? L.av * 0.07 + 3 : 0);
        const y = top - L.loop, e1 = y1 - L.av / 2 - 4 - big(j.from), e2 = y1 - L.av / 2 - 4 - big(j.to), q2 = Math.min(8, e2 - y);
        const a1 = x1 - 5, a2 = x2 + (size === "edit" ? 5 : -2);
        paths.push([`${cls} is-back`, `M${a1} ${e1}V${y + q2}Q${a1} ${y} ${a1 - q2} ${y}H${a2 + q2}Q${a2} ${y} ${a2} ${y + q2}V${e2}`, [a2, e2]]);
        if (j.when && size === "edit") over.push(`<span class="pw-when" style="left:${(x1 + x2) / 2}px;top:${y}px">${esc(j.when)}</span>`);
      } else if (a.l === b.l) {
        paths.push([cls, `M${x1 + q} ${y1}H${x2 - q}`]);
        if (size === "edit") over.push(`<button type="button" class="pw-add" data-add="${key}" aria-label="Add after ${esc(j.from ? stepOf(p, j.from).name : "Start")}" title="Add" style="left:${(x1 + x2) / 2}px;top:${y1}px">${i("plus")}</button>`);
      } else {
        const m = (x1 + x2) / 2;
        paths.push([cls, `M${x1 + q} ${y1}H${m - 9}Q${m} ${y1} ${m} ${y1 + 9}V${y2 - 9}Q${m} ${y2} ${m + 9} ${y2}H${x2 - q}`]);
        if (j.when && size === "edit") over.push(`<span class="pw-when" style="left:${m}px;top:${y2 - 37}px">${esc(j.when)}</span>`);
      }
    }
    const last = p.steps.filter((s) => !s.under).at(-1);
    if (size === "edit") over.push(`<button type="button" class="pw-add" data-add="${last.id}>" aria-label="Add at the end" title="Add" style="left:${X(at[last.id].c) + L.av / 2 + 26}px;top:${Y(0)}px">${i("plus")}</button>`);
    const wires = $(".pw-wires", inn);
    wires.setAttribute("viewBox", `0 0 ${wide} ${high}`);
    // What's taken goes over what isn't.
    wires.innerHTML = paths.sort((a, b) => a[0].includes("is-taken") - b[0].includes("is-taken")).map(([c, d, tip]) => `<path class="${c}" d="${d}"/>${tip ? `<path class="pw-tip ${c}" d="M${tip[0] - 4} ${tip[1] - 5}l4 5 4-5"/>` : ""}`).join("");
    $$(".pw-over", inn).forEach((x) => x.remove());
    if (over.length) inn.insertAdjacentHTML("beforeend", `<div class="pw-over">${over.join("")}</div>`);
    // The step that's open, or at work, in view.
    const on = sel || (r && r.state !== "succeeded" ? visit(r).s : "");
    if (!el.dataset.moved) el.scrollLeft = on ? X(at[on].c) - el.clientWidth / 2 : 0;
    const edges = () => {
      el.toggleAttribute("data-more-l", el.scrollLeft > 1);
      el.toggleAttribute("data-more-r", el.scrollLeft + el.clientWidth < wide - 1);
      const tip = el.closest(".pw-band")?.querySelector(".pw-at");
      // A row narrower than its band is in the middle of it.
      const x = X(sel ? at[sel].c : 0) + Math.max(0, el.clientWidth - wide) / 2 - el.scrollLeft;
      if (tip) Object.assign(tip.style, { left: `${x}px`, visibility: x < 8 || x > el.clientWidth - 8 ? "hidden" : "" });
    };
    el.onscroll = edges;
    edges();
  }

  // ---------- a run ----------
  const STATE = { running: "Running", waiting: "Needs you", failed: "Failed", stopped: "Stopped", succeeded: "Completed" };
  const pill = (r) => `<span class="pw-state is-${r.state}">${r.state === "running" ? '<i class="pulse"></i>' : ""}${STATE[r.state]}</span>`;
  const doing = (r) => { const v = visit(r); return (v.live || ["Reading"])[Math.min(v.live.length - 1, Math.floor((r.t / v.secs) * v.live.length))]; };
  function live(r) {
    const s = stepOf(pipeOf(r), visit(r).s), w = whoOf(r, s);
    return `<button class="live pw-live" type="button" data-step="${s.id}">${face(w.agent, "av--xs")}<b>${s.name}</b><span class="muted" data-doing="${r.id}">${esc(doing(r))}</span><time data-t="${r.id}">${dur(r.t)}</time>${i("next")}</button>`;
  }
  const pics = (names) => `<div class="pw-pics is-${names.length}">${names.map((n) => `<figure><img src="${PICS[n].src}" alt="${n}"><figcaption>${PICS[n].name}</figcaption></figure>`).join("")}</div>`;
  const chg = ([files, add, del]) => `<p class="pw-chg">${i("diff")}${files} file${files === 1 ? "" : "s"}<span class="chg"><b class="chg-add">+${add}</b><b class="chg-del">−${del}</b></span></p>`;
  const prCard = (x) => `<a class="pw-pr" href="#done">${i("pr")}<span><b>${esc(x.title)}</b><small>#${x.n}<span class="chg"><b class="chg-add">+${x.add}</b><b class="chg-del">−${x.del}</b></span></small></span><em>Open</em></a>`;
  const files = (list) => `<p class="pw-files">${list.map((f) => `<span class="chip">${i("file")}${f}</span>`).join("")}</p>`;
  const nth = (n) => ["", "", "2nd time", "3rd time", "4th time"][n] || "";
  function bubble(av, name, via, inside, at, more = "", cls = "cmt-agent") {
    return `<div class="cmt ${cls}" data-msg="1">${av}<div class="cmt-wide"><div class="cmt-bub">${name ? `<b>${name}${via ? ` <span class="via">${via}</span>` : ""}</b>` : ""}${inside}</div><div class="cmt-meta">${at ? `<time>${at}</time>` : ""}${more}</div></div></div>`;
  }
  // What a step handed over, as its agent's message on the run's thread.
  function handed(r, v, k) {
    const p = pipeOf(r), s = stepOf(p, v.s), w = whoOf(r, s), n = r.visits.slice(0, k + 1).filter((x) => x.s === v.s).length;
    const body = `<div class="md"><p>${v.text}</p></div>${v.changes ? chg(v.changes) : ""}${v.files ? files(v.files) : ""}${v.pics ? pics(v.pics) : ""}${v.pr ? prCard(v.pr) : ""}`;
    return bubble(face(w.agent), s.name, [AGENTS[w.agent].name, nth(n)].filter(Boolean).join(" · "), body, v.at, `${v.back ? `<span class="pw-back">${i("undo")}Back to ${stepOf(p, v.back).name}</span>` : ""}<button type="button" data-step="${s.id}">Open</button>`);
  }
  function told(r) {
    return bubble(you(), "You", r.scheduled ? "on a schedule" : "", `<p class="plain">${esc(r.input)}</p>`, r.started, "", "");
  }
  // What a person decides, where the conversation has got to.
  function approval(r) {
    const s = stepOf(pipeOf(r), visit(r).s);
    const before = [...new Set(r.visits.slice(0, r.i).map((v) => v.s))].map((id) => stepOf(pipeOf(r), id)).filter((x) => !x.gate).reverse();
    return `<div class="cmt cmt-open">${mark("pw-mark--sm")}<div class="cmt-wide"><div class="ask pw-ask"><p class="ask-flag">${i("hand")}Approval</p><p class="ask-q">${esc(s.ask)}</p>
      <form class="cmt-form" data-decide><div class="cmt-in"><div class="text-box"><textarea rows="1" data-words placeholder="Add a note" aria-label="Note"></textarea></div></div>
      <div class="pw-ways"><button class="btn btn--dark" type="submit">${i("check")}Approve</button><span class="pk"><button class="btn btn--line" type="button" data-menu="back" aria-haspopup="menu" aria-expanded="${S.menu === "back"}">${i("undo")}Send back</button>${S.menu === "back" ? `<div class="fb-menu pk-menu pw-up" role="menu"><div class="fb-list">${before.map((x) => `<button class="fb-row" type="button" role="menuitem" data-back="${x.id}">${face(whoOf(r, x).agent, "av--xs")}<span class="fb-nm">${x.name}</span></button>`).join("")}</div></div>` : ""}</span></div></form></div></div></div>`;
  }
  function failure(r) {
    const s = stepOf(pipeOf(r), visit(r).s), w = whoOf(r, s);
    return `<div class="cmt cmt-open">${mark("pw-mark--sm")}<div class="cmt-wide"><div class="ask pw-ask pw-bad"><p class="ask-flag">${i("alert")}${s.name} failed</p><p class="ask-q">${AGENTS[w.agent].name} is out of usage until 21:00.</p>
      <div class="pw-ways"><button class="btn btn--dark" type="button" data-do="retry">${i("repeat")}Retry</button>${chip(w, "retry")}</div></div></div></div>`;
  }
  const chip = (w, id) => `<span class="pk launch-opts chips pw-chip"><button class="opt" type="button" data-menu="who:${id}" aria-haspopup="dialog" aria-expanded="${S.menu === `who:${id}`}" title="${esc(says(w))}">${runs(w)}${i("caret")}</button>${S.menu === `who:${id}` ? `<div class="fb-menu pk-menu run-menu pw-up" role="dialog" aria-label="Settings">${settings(w, id)}</div>` : ""}</span>`;
  const approved = (r, v) => bubble(you(), "You", v.sent ? `sent back to ${stepOf(pipeOf(r), v.sent).name}` : "approved", v.said ? `<p class="plain">${esc(v.said)}</p>` : "", v.at, "", v.said ? "" : "pw-just");

  // The run's thread: what each step handed over, and what you decided, in order.
  function everything(r) {
    const done = r.state === "succeeded" ? r.visits : r.visits.slice(0, r.i);
    return told(r) + done.map((v, k) => (stepOf(pipeOf(r), v.s).gate ? approved(r, v) : handed(r, v, k)) + (v.after || []).map((t) => bubble(you(), "You", "", `<p class="plain">${esc(t)}</p>`, "now", "", "")).join("")).join("")
      + { running: () => live(r), waiting: () => approval(r), failed: () => failure(r), stopped: () => `<p class="pw-note">${i("stop")}You stopped the run on ${stepOf(pipeOf(r), visit(r).s).name}.</p>`, succeeded: () => "" }[r.state]();
  }
  // One step's own thread: its instructions, then what its agent did, turn by turn.
  function inside(r, id) {
    const p = pipeOf(r), s = stepOf(p, id);
    if (s.gate) {
      const past = r.visits.slice(0, r.i).filter((v) => v.s === id).map((v) => approved(r, v)).join("");
      return visit(r).s === id && r.state === "waiting" ? past + approval(r) : past || `<p class="pw-empty">${esc(s.ask)}</p>`;
    }
    const w = whoOf(r, s);
    const mine = r.visits.map((v, k) => ({ v, k })).filter(({ v, k }) => v.s === id && k <= r.i);
    const how = `<details class="pw-how"><summary>Instructions</summary><p>${esc(s.text)}</p></details>`;
    if (!mine.length) return `${how.replace("<details", "<details open")}${r.state === "succeeded" ? '<p class="pw-empty">Skipped.</p>' : `<div class="pw-ways">${chip(w, id)}</div>`}`;
    return how + mine.map(({ v, k }) => {
      const going = k === r.i && r.state !== "succeeded";
      const acts = (v.inside || []).slice(0, going ? 1 : 9).map((x) => x.say ? `<div class="cmt cmt-agent cmt-say">${face(w.agent)}<div class="cmt-wide"><div class="cmt-bub"><div class="md"><p>${x.say}</p></div></div></div></div>`
        : x.ran ? `<div class="cmt cmt-agent cmt-edits">${face(w.agent)}<div class="cmt-wide"><pre class="pw-ran"><b>$ ${esc(x.ran)}</b>\n${esc(x.out)}</pre></div></div>`
        : `<div class="cmt cmt-agent cmt-edits">${face(w.agent)}<div class="cmt-wide"><div class="ed-file"><p class="dv-file"><span class="chg-path"><span class="dir">${x.edit[0]}</span><b>${x.edit[1]}</b></span>${x.edit[4] ? '<span class="tag">new</span>' : ""}<span class="chg"><b class="chg-add">+${x.edit[2]}</b>${x.edit[3] ? `<b class="chg-del">−${x.edit[3]}</b>` : ""}</span></p><div class="pw-diff"><table class="dv-t"><tbody>${x.diff.map(([k2, ln, t]) => `<tr class="${{ "+": "dv-add", "-": "dv-del" }[k2] || ""}"><td class="ln">${ln}</td><td class="code"><span class="sign">${k2 === "-" ? "−" : k2}</span>${esc(t)}</td></tr>`).join("")}</tbody></table></div></div></div></div>`).join("");
      // What the step was handed: what you typed, the step before, or you, on an approval.
      const from = r.visits[k - 1], before = from && stepOf(p, from.s), by = !before || before.gate ? "You" : before.name;
      const back = from && (from.sent || from.back) === id;
      const words = !from ? esc(r.input) : before.gate ? esc(from.said || "") : from.text;
      const sent = `<p class="pw-note">${i(back ? "undo" : "next")}${back ? `${by} sent the work back` : before?.gate ? "You approved" : `From ${before ? by : "you"}`}</p>${words ? `<p class="pw-why">${words}</p>` : ""}`;
      const end = going ? { running: live(r), failed: failure(r), stopped: `<p class="pw-note">${i("stop")}Stopped.</p>`, waiting: "" }[r.state] || ""
        : bubble(face(w.agent), "", "", `<div class="md"><p>${v.text}</p></div>${v.changes ? chg(v.changes) : ""}${v.files ? files(v.files) : ""}${v.pics ? pics(v.pics) : ""}${v.pr ? prCard(v.pr) : ""}`, v.at);
      return sent + acts + end + (v.words || []).map((t) => bubble(you(), "You", "", `<p class="plain">${esc(t)}</p>`, "now", "", "")).join("");
    }).join("");
  }
  // Who a message goes to: the step that's open, or the one at work.
  function to(r) {
    const p = pipeOf(r), id = S.sel && !stepOf(p, S.sel).gate ? S.sel : null;
    if (id) return (r.state === "failed" && visit(r).s === id) || !r.visits.slice(0, r.i + 1).some((v) => v.s === id) ? null : stepOf(p, id);
    if (S.sel || ["waiting", "failed"].includes(r.state)) return null;
    return stepOf(p, r.visits.slice(0, r.i + 1).findLast((v) => !stepOf(p, v.s).gate).s);
  }
  function reply(r) {
    const s = to(r);
    if (!s) return "";
    const w = whoOf(r, s), name = AGENTS[w.agent].name;
    return `<form class="cmt-form pw-reply" data-say="${s.id}"><div class="cmt-in"><div class="text-box"><textarea rows="1" placeholder="Message ${name}" aria-label="Message ${name}"></textarea><div class="text-acts"><button class="icon-btn" type="button" aria-label="Attach files" title="Attach files">${i("clip")}</button><button class="btn btn--dark reply-send" type="submit">${i("arrowUp")}<span class="q-lbl">Send</span></button></div></div></div>
      <div class="launch-opts chips"><span class="opt opt--static" title="${esc(says(w))}">${face(w.agent, "av--xs")}<span class="opt-v opt-v--strong">${s.name}</span><span class="opt-v opt-model">${name}, ${modelOf(w).name}</span>${meter(w)}</span></div></form>`;
  }

  const acts = (r) => ({
    running: `<button class="btn btn--sm btn--line" type="button" data-do="stop">${i("stop")}Stop</button>`,
    waiting: `<button class="btn btn--sm btn--line" type="button" data-do="stop">${i("stop")}Stop</button>`,
    failed: "",
    stopped: `<button class="btn btn--sm btn--dark" type="button" data-do="retry">${i("play")}Go on</button>`,
    succeeded: `<button class="btn btn--sm btn--line" type="button" data-ask="${r.pipe}">${i("repeat")}Run again</button>`,
  })[r.state] + `<button class="btn btn--sm btn--line" type="button" data-edit="${r.pipe}">${i("pencil")}Edit</button>`;
  const meta = (r, full) => `<div class="post-meta"><span class="chip chip--machine">${i("laptop")}brick</span><span class="chip chip--ws">${i("folder")}${r.folder}</span>${full ? `<span class="chip chip--branch">${r.branch}</span>` : ""}<span>${r.started}</span></div>`;
  // Where a run is, in as few words as there are.
  const where = (r) => (r.state === "running" ? `<b>${stepOf(pipeOf(r), visit(r).s).name}</b><time data-t="${r.id}">${dur(r.t)}</time>` : pill(r));
  function band(r) {
    const p = pipeOf(r);
    return `<section class="pw-band" aria-label="${esc(p.name)}"><header class="pw-top">${pill(r)}<time data-total="${r.id}">${dur(total(r))}</time><span class="pw-acts">${acts(r)}</span></header>
      ${line("thread", { p, r, size: "thread", sel: S.sel, start: "All" })}<i class="pw-at"></i></section>
      <div class="pw-stick" hidden><div class="pw-stuck"><div class="pw-stuck-in">${line("stuck", { p, r, size: "stuck", sel: S.sel, start: "All" })}<span class="pw-where">${where(r)}</span>${["running", "waiting"].includes(r.state) ? `<button class="btn btn--sm btn--line" type="button" data-do="stop" aria-label="Stop" title="Stop">${i("stop")}</button>` : ""}</div></div></div>`;
  }
  function times(r) {
    const p = pipeOf(r), by = new Map();
    r.visits.slice(0, r.i + 1).forEach((v, k) => v.secs && by.set(v.s, (by.get(v.s) || 0) + (k === r.i && r.state !== "succeeded" ? r.t : v.secs)));
    const most = Math.max(...by.values());
    return `<div class="pw-time">${[...by].map(([id, t]) => { const s = stepOf(p, id); return `<div${r.state === "running" && visit(r).s === id ? ' class="is-now"' : ""}>${face(whoOf(r, s).agent, "")}<span><b>${s.name}</b><i style="width:${Math.max(3, (t / most) * 100)}%"></i></span><span>${t < 60 ? "1m" : `${Math.round(t / 60)}m`}</span></div>`; }).join("")}</div>`;
  }
  function thread() {
    const r = R[S.run], p = pipeOf(r), v = visit(r);
    const got = r.visits.slice(0, r.state === "succeeded" ? undefined : r.i).flatMap((x) => [...(x.files || []), ...(x.pics || []).map((n) => PICS[n].name)]);
    return `<div class="sess-shell thread-page pw-run"><main><p class="crumbs crumbs--thread"><a href="#feed">Feed</a><span class="sep">/</span><span>${p.name}</span></p>
      <article class="card post post--full"><header class="post-head"><a href="#editor" title="${p.name}">${mark()}</a><div class="post-who"><div class="post-tools"><button class="icon-btn" type="button" aria-label="More" title="More" data-menu="more">${i("dots")}</button>${S.menu === "more" ? `<div class="fb-menu pk-menu pw-more" role="menu"><div class="fb-list">${[["pin", "Pin"], ["archive", "Archive"], ["eyeOff", "Hide"]].map(([a, b]) => `<button class="fb-row" type="button" data-toast="${b === "Pin" ? "Pinned" : b === "Hide" ? "Hidden" : "Archived"}.">${i(a)}<span class="fb-nm">${b}</span></button>`).join("")}</div></div>` : ""}<button class="btn btn--line share-btn" type="button" data-toast="Only you.">${i("lock")}<span class="share-w">Share</span></button></div>
      <a href="#editor"><b>${p.name}</b></a>${meta(r, true)}</div></header>
      <h1 class="post-title post-title--big">${esc(r.title)}</h1>${band(r)}
      <div class="comments pw-convo" id="convo">${S.sel ? inside(r, S.sel) : everything(r)}</div>${reply(r)}</article></main>
      <aside class="rail sess-side"><section class="card rail-card"><h3 class="rail-h">Time</h3>${times(r)}</section>
      ${got.length ? `<section class="card rail-card"><h3 class="rail-h">Files</h3>${got.map((f) => `<p class="pw-file">${i("file")}${f}</p>`).join("")}</section>` : ""}</aside></div>`;
  }

  // ---------- the feed ----------
  function runCard(id) {
    const r = R[id], p = pipeOf(r), v = visit(r), last = r.visits[r.i - 1];
    const verb = { running: "is running", waiting: "needs you", failed: "failed", stopped: "is stopped", succeeded: "is done" }[r.state];
    return `<article class="card post pw-card${r.state === "waiting" ? " post--ask" : ""}" data-open="${id}"><header class="post-head">${mark()}<div class="post-who"><a href="#run"><b>${p.name}</b></a> <span class="verb">${verb}</span>${meta(r)}</div></header>
      <h2 class="post-title"><a href="#run">${esc(r.title)}</a></h2>
      <section class="pw-band pw-band--card">${line(`card-${id}`, { p, r, size: "card", sel: null })}</section>
      ${r.state === "running" ? live(r) : r.state === "waiting" ? `${last?.pics ? pics(last.pics) : `<p class="post-text">${last.text}</p>`}<div class="ask pw-ask"><p class="ask-q">${esc(stepOf(p, v.s).ask)}</p><div class="pw-ways"><button class="btn btn--dark" type="button" data-yes="${id}">${i("check")}Approve</button><button class="btn btn--line" type="button" data-goto="${id}">${i("undo")}Send back</button></div></div>` : r.state === "succeeded" ? prCard(r.visits.at(-1).pr || { title: r.title, n: 31, add: 0, del: 0 }) : ""}
      <div class="post-acts"><button type="button" data-toast="Pinned.">${i("pin")}Pin</button>${["running", "waiting"].includes(r.state) ? `<button type="button" data-stop="${id}">${i("stop")}Stop</button>` : ""}<button type="button" data-toast="Hidden.">${i("eyeOff")}Hide</button><button type="button" data-toast="Archived.">${i("archive")}Archive</button></div></article>`;
  }
  const plainCard = `<article class="card post"><header class="post-head">${face("claude", "", '<i class="on"></i>')}<div class="post-who"><b>Claude finch</b> <span class="verb">is working</span><div class="post-meta"><span class="chip chip--machine">${i("laptop")}brick</span><span class="chip chip--ws">${i("folder")}core-api</span><span>12m</span></div></div></header>
    <h2 class="post-title">Cut dead tests from core-api</h2><p class="post-text">About 20k of the suite's 253k lines can go now. Three pull requests.</p><div class="live"><i class="pulse"></i><b>Open pull request 2 of 3</b><time>8m 18s</time></div>
    <div class="post-acts"><button type="button" data-toast="Pinned.">${i("pin")}Pin</button><button type="button" data-toast="Stopped.">${i("stop")}Stop</button><button type="button" data-toast="Hidden.">${i("eyeOff")}Hide</button><button type="button" data-toast="Archived.">${i("archive")}Archive</button></div></article>`;
  function side() {
    const dot = (r) => `<i class="on${r.state === "waiting" || r.state === "failed" ? " on--needs" : r.state === "running" ? "" : " on--idle"}"></i>`;
    const row = (id) => `<li><a href="#run" data-goto="${id}"><span class="pw-mark pw-mark--xs">${i("branch")}${dot(R[id])}</span><span class="t">${esc(R[id].title)}</span></a></li>`;
    return `<aside class="col-side"><ul class="nav nav--top"><li><a class="is-on" href="#feed"><span class="ico">${i("home")}</span>Feed</a></li><li><a href="#pipelines"><span class="ico">${i("branch")}</span>Pipelines</a></li><li class="has-fold"><a><span class="ico">${i("laptop")}</span>Machines</a></li>
      <li class="nav-sub"><ul class="nav nav--machines"><li class="has-fold"><a><span class="m-ico">${i("laptop")}</span><span class="ag-name"><b>brick</b></span><span class="side-n">3</span></a></li><li class="ag-threads"><ul class="wip-nav">${row("issue31")}${row("orders")}<li><a><span class="av av--xs av--pic"><img alt="" src="${BIRDS.claude}"><i class="on"></i></span><span class="t">Cut dead tests from core-api</span></a></li></ul></li></ul></li></ul></aside>`;
  }
  const feed = () => `<div class="shell feed-shell pw-feed">${side()}<main class="feed"><div class="posts">${runCard("issue31")}${runCard("orders")}${plainCard}</div></main></div>`;

  // ---------- the editor ----------
  function open(id) {
    E = { id, p: copy(PIPES[id]), sel: PIPES[id].steps.find((s) => !s.under && !s.gate).id, undo: [], dirty: false };
  }
  // Agent, model, effort and access, each with what this agent has. The same in a menu and laid open on the editor.
  function settings(w, id) {
    const a = AGENTS[w.agent], ef = effortsOf(w);
    const seg = (key, label, list, on, text, note = {}) => `<div class="run-row pw-set"><span class="run-lbl">${label}</span><div class="seg" role="radiogroup" aria-label="${label}">${list.map((x) => `<button type="button" role="radio" aria-checked="${x === on}" class="${x === on ? "is-on" : ""}${x === "full" ? " is-risk" : ""}" data-set="${id}|${key}|${x}" title="${esc([text[x].text || text[x], note[x]?.note].filter(Boolean).join(": "))}">${SHORT[x] || text[x].text || text[x]}</button>`).join("")}</div></div>`;
    const by = new Set(a.models.map((m) => m.by)).size > 1;
    const list = S.menu === `model:${id}` ? `<div class="fb-menu pk-menu pw-models" role="menu"><div class="fb-list">${a.models.map((m, k) => `${by && m.by !== a.models[k - 1]?.by ? `<div class="pk-div">${m.by}</div>` : ""}<button class="fb-row fb-row--one${m.id === modelOf(w).id ? " is-on" : ""}" type="button" role="menuitemradio" aria-checked="${m.id === modelOf(w).id}" data-set="${id}|model|${m.id}"><span class="fb-nm">${m.name}</span></button>`).join("")}</div></div>` : "";
    return `<div class="pw-agents" role="radiogroup" aria-label="Agent">${Object.entries(AGENTS).map(([k, x]) => `<button type="button" role="radio" aria-checked="${k === w.agent}" data-set="${id}|agent|${k}">${face(k, "")}<span>${x.name}</span></button>`).join("")}</div>
      <div class="run-row pw-set"><span class="run-lbl">Model</span><span class="pk"><button class="pw-model" type="button" data-menu="model:${id}" aria-haspopup="menu" aria-expanded="${S.menu === `model:${id}`}"><span class="opt-v">${modelOf(w).name}</span>${i("caret")}</button>${list}</span></div>
      ${ef.length ? seg("effort", "Effort", ef, w.effort, EFFORT) : ""}${seg("mode", "Access", a.modes, w.mode, ACCESS, ACCESS)}`;
  }
  // Another agent keeps what the two have in common: the nearest effort, and an access both have.
  function set(w, key, value) {
    w[key] = value;
    if (key === "agent") w.model = AGENTS[value].models[0].id;
    const ef = effortsOf(w), all = ["off", "low", "medium", "high", "xhigh", "max"];
    if (!ef.length) w.effort = "";
    else if (!ef.includes(w.effort)) w.effort = [...ef].sort((a, b) => Math.abs(all.indexOf(a) - all.indexOf(w.effort || "high")) - Math.abs(all.indexOf(b) - all.indexOf(w.effort || "high")))[0];
    if (!AGENTS[w.agent].modes.includes(w.mode)) w.mode = "ask";
  }
  function form() {
    const s = E.sel ? stepOf(E.p, E.sel) : null;
    if (!s) {
      const on = E.p.when === "Manually";
      return `<div class="pw-form pw-form--one"><div><h2 class="pw-h">Start</h2><div class="seg pw-seg" role="radiogroup" aria-label="Start">${[["Manually", on], ["On a schedule", !on]].map(([t, x]) => `<button type="button" role="radio" aria-checked="${x}" class="${x ? "is-on" : ""}" data-when="${t}">${t}</button>`).join("")}</div>${on ? "" : `<label class="pw-f">When<input type="text" value="${E.p.when}" data-field="when"></label>`}</div></div>`;
    }
    if (s.gate) return `<div class="pw-form pw-form--one"><div><div class="pw-name-row"><h2 class="pw-h">Approval</h2><button class="icon-btn" type="button" data-do="drop" aria-label="Remove" title="Remove">${i("trash")}</button></div><label class="pw-f">Question<textarea rows="2" data-field="ask" placeholder="What to approve">${esc(s.ask)}</textarea></label></div></div>`;
    const others = E.p.steps.filter((x) => x.id !== s.id);
    const routes = s.to.map((t, k) => `<div class="pw-route">${s.to.length > 1 ? `<input type="text" value="${esc(t.when)}" data-when-of="${k}" placeholder="When" aria-label="When">` : ""}<span class="pk"><button class="pw-model" type="button" data-menu="to:${k}" aria-haspopup="menu" aria-expanded="${S.menu === `to:${k}`}">${i("next")}<span class="opt-v">${esc(stepOf(E.p, t.to)?.name || "End")}</span>${i("caret")}</button>${S.menu === `to:${k}` ? `<div class="fb-menu pk-menu pw-models" role="menu"><div class="fb-list">${others.map((x) => `<button class="fb-row fb-row--one${x.id === t.to ? " is-on" : ""}" type="button" data-to="${k}|${x.id}">${x.gate ? you("av--xs") : face(x.who.agent, "av--xs")}<span class="fb-nm">${esc(x.name)}</span></button>`).join("")}</div></div>` : ""}</span>${s.to.length > 1 ? `<button class="icon-btn" type="button" data-unroute="${k}" aria-label="Remove route" title="Remove route">${i("x")}</button>` : ""}</div>`).join("");
    return `<div class="pw-form"><div><div class="pw-name-row"><input class="pw-h" data-field="name" value="${esc(s.name)}" placeholder="Name" aria-label="Name"><button class="icon-btn" type="button" data-do="drop" aria-label="Remove" title="Remove">${i("trash")}</button></div>
        <textarea class="pw-text" data-field="text" placeholder="What to do" aria-label="Instructions">${esc(s.text)}</textarea>
        <label class="pw-f">Hands over<input type="text" data-field="out" value="${esc(s.out)}" placeholder="What the next step gets"></label></div>
      <div class="pw-side">${settings(s.who, "edit")}<div class="run-row pw-set pw-next"><span class="run-lbl">Next</span><div>${routes || '<span class="pw-end">End</span>'}<button class="btn btn--sm btn--ghost" type="button" data-do="route">${i("plus")}Add route</button></div></div></div></div>`;
  }
  function editor() {
    if (!E) open("issue");
    const { p } = E;
    return `<div class="pw-page"><p class="crumbs"><a href="#pipelines">Pipelines</a><span class="sep">/</span><span>${esc(p.name)}</span></p>
      <section class="card pw-editor"><header class="pw-ehead">${mark()}<input class="pw-title" data-pipe-name value="${esc(p.name)}" aria-label="Name"><span class="pw-acts">${E.undo.length ? `<button class="icon-btn" type="button" data-do="undo" aria-label="Undo" title="Undo">${i("undo")}</button>` : ""}<button class="btn btn--line" type="button" data-do="save"${E.dirty ? "" : " disabled"}>Save</button><button class="btn btn--dark" type="button" data-ask="${E.id}">${i("play")}Run</button></span></header>
      <section class="pw-band pw-band--edit">${line("edit", { p, size: "edit", sel: E.sel, start: "Start" })}<i class="pw-at"></i>${S.menu?.startsWith("add:") ? `<div class="fb-menu pk-menu pw-addmenu" role="menu"><div class="fb-list"><button class="fb-row" type="button" data-put="step">${i("agents")}<span class="fb-nm">Step</span></button><button class="fb-row" type="button" data-put="gate">${i("hand")}<span class="fb-nm">Approval</span></button></div></div>` : ""}</section>
      ${form()}
      <form class="pw-askbox" data-change><div class="cmt-in"><div class="text-box"><textarea rows="1" placeholder="Ask for a change" aria-label="Ask for a change"></textarea><div class="text-acts"><button class="btn btn--dark reply-send" type="submit">${i("arrowUp")}<span class="q-lbl">Send</span></button></div></div></div><div class="launch-opts chips"><span class="opt opt--static">${runs({ agent: "claude", model: "opus", effort: "high", mode: "auto" })}</span></div></form></section></div>`;
  }
  const keep = () => { E.undo.push({ p: copy(E.p), sel: E.sel }); E.dirty = true; };
  function put(kind) {
    const [from, to2] = S.menu.slice(4).split(">");
    keep();
    const id = `new${E.undo.length}`;
    const was = stepOf(E.p, from);
    const n = kind === "gate" ? gate(id, "", []) : step(id, "New step", copy((was?.who && was) || E.p.steps.find((s) => s.who)).who, "", "", []);
    if (to2) n.to = [{ to: to2 }];
    if (was) { if (to2) was.to.find((t) => t.to === to2).to = id; else was.to.push({ to: id }); }
    E.p.steps.splice(was ? E.p.steps.indexOf(was) + 1 : 0, 0, n);
    E.sel = id;
    S.menu = null;
    draw();
    $("[data-field=name], [data-field=ask]")?.select();
  }
  function drop() {
    keep();
    const s = stepOf(E.p, E.sel), next = s.to[0]?.to;
    for (const x of E.p.steps) x.to = x.to.flatMap((t) => (t.to !== s.id ? [t] : next && next !== x.id ? [{ ...t, to: next }] : []));
    E.p.steps = E.p.steps.filter((x) => x !== s);
    for (const x of E.p.steps) if (x.under === s.id) x.under = E.p.steps.find((y) => !y.under && y !== x)?.id;
    E.sel = next && stepOf(E.p, next) ? next : E.p.steps[0]?.id;
    draw();
  }

  // ---------- the list ----------
  const list = () => `<div class="pw-page"><header class="pw-lhead"><h1>Pipelines</h1><button class="btn btn--dark" type="button" data-do="new">${i("plus")}New pipeline</button></header><div class="pw-list">${Object.entries(PIPES).map(([id, p]) => `<section class="card pw-item"><header class="pw-ehead">${mark()}<h2><a href="#editor" data-edit="${id}">${p.name}</a></h2><span class="pw-acts"><button class="btn btn--line pw-wide" type="button" data-edit="${id}">${i("pencil")}Edit</button><button class="btn btn--dark" type="button" data-ask="${id}">${i("play")}Run</button></span></header><section class="pw-band pw-band--card" data-edit="${id}">${line(`list-${id}`, { p, size: "card", sel: null })}</section><p class="pw-last">${p.when === "Manually" ? "" : `<span>${i("clock")}${p.when}</span>`}<span class="pw-state is-${p.last.state}">${STATE[p.last.state]}</span><span>${p.last.ago}</span></p></section>`).join("")}</div></div>`;

  // ---------- the page ----------
  const SCREENS = [["feed", "Feed"], ["run", "Running"], ["needs", "Needs you"], ["failed", "Failed"], ["done", "Completed"], ["editor", "Editor"], ["pipelines", "Pipelines"]];
  const onRun = () => ["run", "needs", "failed", "done"].includes(S.screen);
  function top() {
    const r = R[S.run];
    return `<header class="top"><div class="top-left"><button class="menu-btn" type="button" aria-label="Menu" title="Menu" data-go="feed">${i("menu")}</button><a class="wordmark" href="#feed">agentbook</a></div><div class="search search--btn"><button class="search-trigger" type="button" data-toast="Search opens here.">${i("search")}<span class="search-label">Search</span><kbd>⌘K</kbd></button></div><div class="top-right"><span class="me">${you()}</span></div></header>
      <header class="top top--phone${onRun() ? " top--thread" : ""}"><div class="top-left">${S.screen === "feed" ? you() : `<button class="top-back" type="button" aria-label="Back" title="Back" data-go="${S.screen === "editor" ? "pipelines" : "feed"}">${i("back")}</button>`}</div>${onRun() ? `<a class="top-thread" href="#editor"><b>${pipeOf(r).name}</b><small><i class="fb-dot fb-dot--${r.state === "waiting" || r.state === "failed" ? "needs" : r.state === "running" ? "live" : ""}"></i>${STATE[r.state]}</small></a>` : `<a class="wordmark" href="#feed">agentbook</a>`}<div class="top-right"><button class="round search-btn" type="button" aria-label="Search" title="Search" data-toast="Search opens here.">${i("search")}</button></div></header>`;
  }
  function draw() {
    const words = $("[data-words]")?.value, y = scrollY;
    for (const k of Object.keys(drawn)) delete drawn[k];
    $("#app").innerHTML = top() + ({ feed, editor, pipelines: list }[S.screen] || thread)();
    $(".mk").innerHTML = SCREENS.map(([k, t]) => `<a href="#${k}" class="${k === S.screen ? "is-on" : ""}">${t}</a>`).join("") + `<button type="button" data-do="play" class="${S.play ? "is-on" : ""}">${i(S.play ? "pause" : "play")}${S.play ? "Pause" : "Play a run"}</button>`;
    $$(".pw-line").forEach((el) => el.clientWidth && layOut(el));
    if (words) $("[data-words]") && ($("[data-words]").value = words);
    $$("textarea").forEach(grow);
    place();
    scrollTo(0, y);
    stick();
  }
  function grow(t) { t.style.height = "auto"; t.style.height = `${t.scrollHeight + 2}px`; }
  // The + menu under its +.
  function place() {
    const m = $(".pw-addmenu"), b = S.menu?.startsWith("add:") && $(`[data-add="${CSS.escape(S.menu.slice(4))}"]`);
    if (!m || !b) return;
    const box = m.parentElement.getBoundingClientRect(), at = b.getBoundingClientRect();
    m.style.left = `${Math.max(8, Math.min(box.width - m.offsetWidth - 8, at.left + at.width / 2 - box.left - m.offsetWidth / 2))}px`;
    m.style.top = `${at.bottom - box.top + 6}px`;
  }
  // The line again, small, at the top of the window while its own is scrolled past.
  function stick() {
    const b = $(".pw-run .pw-band"), s = $(".pw-stick");
    if (!b || !s) return;
    const past = b.getBoundingClientRect().bottom < 60 + 40;
    if (past === !s.hidden) return;
    s.hidden = !past;
    if (past) layOut($(".pw-line", s));
  }
  const go = (screen) => (location.hash = screen);
  function route() {
    const k = location.hash.slice(1).split("?")[0] || "feed";
    const from = S.screen;
    Object.assign(S, { screen: SCREENS.some(([x]) => x === k) ? k : "run", menu: null });
    if (AT[k] && !S.kept) { S.play = null; const [id, at, st, part] = AT[k]; S.run = id; S.sel = null; reset(id, at, st, part); }
    const to = S.kept || (from === k ? "keep" : "top");
    S.kept = "";
    if (k === "editor" && !E) open("issue");
    draw();
    if (to === "top") scrollTo(0, 0);
    if (to === "end") scrollTo({ top: document.documentElement.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  // To a screen, with its run as it is now rather than as the mock's bar has it.
  const stay = (screen, at = "keep") => { S.kept = at; if (location.hash === `#${screen}`) route(); else go(screen); };
  const screenOf = (r) => ({ running: "run", waiting: "needs", failed: "failed", stopped: "run", succeeded: "done" })[r.state];
  function show(id, sel = null) { S.run = id; S.sel = sel; stay(screenOf(R[id]), "top"); }

  // ---------- a run going on ----------
  const SPEED = 5200; // how long a step of a run takes here
  function next(r) {
    if (r.i === r.visits.length - 1) { r.state = "succeeded"; S.play = null; }
    else { r.i++; r.t = 0; r.state = stepOf(pipeOf(r), visit(r).s).gate ? "waiting" : "running"; }
    if (r.state === "waiting") S.play = null;
    if (onRun() && S.run === r.id) stay(screenOf(r), S.sel ? "keep" : "end"); else draw();
  }
  const goOn = (r) => { r.state = "running"; r.t = 0; S.play = r.id; };
  let was = Date.now();
  setInterval(() => {
    const now = Date.now(), gone = now - was;
    was = now;
    for (const r of Object.values(R)) if (r.state === "running") {
      const secs = visit(r).secs;
      r.t = S.play === r.id ? r.t + (gone / SPEED) * secs : Math.min(secs * 0.97, r.t + gone / 1000);
      if (S.play === r.id && r.t >= secs) { next(r); continue; }
      $$(`[data-t="${r.id}"]`).forEach((x) => (x.textContent = dur(r.t)));
      $$(`[data-total="${r.id}"]`).forEach((x) => (x.textContent = dur(total(r))));
      $$(`[data-doing="${r.id}"]`).forEach((x) => { const t = doing(r); if (x.textContent !== t) x.textContent = t; });
    }
  }, 250);
  function approve(id, said = "") {
    const r = R[id];
    Object.assign(visit(r), { said, at: visit(r).at });
    r.i++;
    goOn(r);
  }
  function sendBack(id, to2, said) {
    const r = R[id];
    // From there on, the run goes over the same steps again.
    const from = r.visits.findLastIndex((v, k) => k < r.i && v.s === to2);
    const again = r.visits.slice(from, r.i).map((v) => ({ ...v, back: undefined, at: "now" }));
    const mine = { ...visit(r), at: "now", sent: to2, said };
    r.visits = [...r.visits.slice(0, r.i), mine, ...again, { ...visit(r), said: "" }, ...r.visits.slice(r.i + 1)];
    r.i++;
    goOn(r);
  }
  const say = (t) => { const x = $("#toast"); x.textContent = t; x.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => (x.hidden = true), 2600); };
  function ask(id) {
    // From the editor, the pipeline as it is there.
    const d = $("#ask"), p = S.screen === "editor" && E?.id === id ? E.p : PIPES[id];
    const full = p.steps.filter((s) => s.who?.mode === "full").map((s) => esc(s.name)).join(", ");
    d.innerHTML = `<form class="pipe-form pw-start-form" data-start="${id}"><div class="pipe-tools"><h2>${p.name}</h2><button type="button" class="icon-btn" data-do="close" aria-label="Close" title="Close">${i("x")}</button></div><textarea rows="4" placeholder="${p.asks}" aria-label="${p.asks}" autofocus></textarea>${full ? `<p class="pw-full">${i("unlock")}<b>Full access</b><span>${full}</span></p>` : ""}<div class="pw-foot"><span class="launch-opts chips"><span class="opt opt--static">${i("folder")}<span class="opt-v opt-v--strong">${id === "news" ? "newsletter" : "tinyshop"}</span><span class="opt-v">main</span></span></span><button type="submit" class="btn btn--dark">${i("play")}Start</button></div></form>`;
    d.showModal();
  }

  addEventListener("hashchange", route);
  addEventListener("resize", () => { $$(".pw-line").forEach((el) => el.clientWidth && layOut(el)); stick(); });
  addEventListener("scroll", stick, { passive: true });
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.matches("textarea")) grow(t);
    if (!E || !t.closest(".pw-editor")) return;
    if (t.matches("[data-field], [data-when-of], [data-pipe-name]") && !t.dataset.kept) { keep(); t.dataset.kept = "1"; $("[data-do=save]").disabled = false; }
    const s = stepOf(E.p, E.sel);
    if (t.dataset.field === "when") E.p.when = t.value;
    else if (t.dataset.field) s[t.dataset.field] = t.value;
    if (t.dataset.whenOf) s.to[t.dataset.whenOf].when = t.value;
    if ("pipeName" in t.dataset) E.p.name = t.value;
    if (t.dataset.field === "name") $(`.pw-line--edit [data-step="${s.id}"] .pw-name`).textContent = t.value || "New step";
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target, words = $("textarea", f)?.value.trim() || "";
    if (f.matches("[data-decide]")) { approve(S.run, words); stay("run", "end"); }
    else if (f.matches("[data-say]") && words) {
      const r = R[S.run], v = r.visits.slice(0, r.i + 1).findLast((x) => x.s === f.dataset.say);
      (v.words ||= []).push(words);
      S.sel = f.dataset.say;
      draw();
    } else if (f.matches("[data-change]") && words) { say("Claude is changing the steps."); $("textarea", f).value = ""; }
    else if (f.matches("[data-start]")) {
      $("#ask").close();
      reset("orders", 0, "running", 0);
      if (words) Object.assign(R.orders, { title: words.split("\n")[0].slice(0, 80), input: words });
      S.play = "orders";
      show("orders");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && S.menu) { S.menu = null; draw(); }
    if (e.key === "Enter" && !e.shiftKey && e.target.matches("[data-say] textarea, [data-change] textarea")) { e.preventDefault(); e.target.form.requestSubmit(); }
  });
  document.addEventListener("click", (e) => {
    const hit = (s) => e.target.closest(s);
    let t;
    if ((t = hit("[data-toast]"))) { e.preventDefault(); if (S.menu) { S.menu = null; draw(); } return say(t.dataset.toast); }
    if ((t = hit("[data-go]"))) return go(t.dataset.go);
    if ((t = hit("[data-goto]"))) { e.preventDefault(); return show(t.dataset.goto); }
    if ((t = hit("[data-yes]"))) { approve(t.dataset.yes); return draw(); }
    if ((t = hit("[data-stop]"))) { R[t.dataset.stop].state = "stopped"; return draw(); }
    if ((t = hit("[data-ask]"))) return ask(t.dataset.ask);
    if ((t = hit("[data-edit]"))) { e.preventDefault(); if (E?.id !== t.dataset.edit) open(t.dataset.edit); return go("editor"); }
    if ((t = hit("[data-menu]"))) { S.menu = S.menu === t.dataset.menu ? null : t.dataset.menu; return draw(); }
    if ((t = hit("[data-add]"))) { S.menu = S.menu === `add:${t.dataset.add}` ? null : `add:${t.dataset.add}`; return draw(); }
    if ((t = hit("[data-put]"))) return put(t.dataset.put);
    if ((t = hit("[data-back]"))) { sendBack(S.run, t.dataset.back, $("[data-words]")?.value.trim()); S.menu = null; return stay("run", "end"); }
    if ((t = hit("[data-set]"))) {
      const [id, key, value] = t.dataset.set.split("|");
      if (id === "edit") { keep(); set(stepOf(E.p, E.sel).who, key, value); }
      else { const r = R[S.run], s = stepOf(pipeOf(r), id === "retry" ? visit(r).s : id); r.who[s.id] ||= copy(s.who); set(r.who[s.id], key, value); }
      if (key === "model") S.menu = id === "edit" ? null : `who:${id}`;
      return draw();
    }
    if ((t = hit("[data-to]"))) { const [k, id] = t.dataset.to.split("|"); keep(); stepOf(E.p, E.sel).to[k].to = id; S.menu = null; return draw(); }
    if ((t = hit("[data-unroute]"))) { keep(); stepOf(E.p, E.sel).to.splice(Number(t.dataset.unroute), 1); return draw(); }
    if ((t = hit("[data-when]"))) { keep(); E.p.when = t.dataset.when === "Manually" ? "Manually" : "Weekdays at 09:00"; return draw(); }
    if ((t = hit("[data-do]"))) {
      const r = R[S.run];
      return {
        stop: () => { r.state = "stopped"; S.play = null; stay("run"); },
        retry: () => { goOn(r); S.menu = null; stay("run", "end"); },
        play: () => { if (S.play) { S.play = null; return draw(); } reset("orders", 0, "running", 0); S.play = "orders"; show("orders"); },
        undo: () => { Object.assign(E, E.undo.pop()); draw(); },
        save: () => { E.dirty = false; PIPES[E.id] = copy(E.p); say("Saved."); draw(); },
        drop, route: () => { keep(); const s = stepOf(E.p, E.sel); s.to.push({ to: E.p.steps.find((x) => x.id !== s.id && !s.to.some((y) => y.to === x.id))?.id || E.p.steps[0].id, when: "" }); draw(); },
        new: () => { PIPES.blank = { name: "New pipeline", when: "Manually", last: { state: "succeeded", ago: "" }, steps: [step("one", "First step", who("claude", "opus", "high", "auto"), "", "", [])] }; open("blank"); delete PIPES.blank; go("editor"); },
        close: () => $("#ask").close(),
      }[t.dataset.do]();
    }
    if ((t = hit(".pw-node"))) {
      const id = t.dataset.step || null, el = t.closest(".pw-line");
      if (el.dataset.line === "edit") { E.sel = id; S.menu = null; return draw(); }
      if (el.dataset.line.startsWith("card-")) return show(el.dataset.line.slice(5), id);
      if (el.dataset.line.startsWith("list-")) { open(el.dataset.line.slice(5)); if (id) E.sel = id; return go("editor"); }
      S.sel = id;
      S.menu = null;
      return draw();
    }
    if ((t = hit("[data-step]"))) { const card = t.closest("[data-open]"); if (card) return show(card.dataset.open, t.dataset.step); S.sel = t.dataset.step; return draw(); }
    if ((t = hit("[data-open]")) && hit("a")) { e.preventDefault(); return show(t.dataset.open); }
    if (S.menu && !hit(".fb-menu")) { S.menu = null; draw(); }
  });
  $("#ask").addEventListener("click", (e) => e.target === $("#ask") && $("#ask").close());
  document.fonts?.ready.then(() => $$(".pw-line").forEach((el) => el.clientWidth && layOut(el)));
  route();
}
