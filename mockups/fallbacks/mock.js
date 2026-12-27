// The Fallbacks card, working: add, edit, reorder, remove, and what the switch does in a thread.
const $ = (s, el = document) => el.querySelector(s);
const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
const EFFORTS = ["Low", "Med", "High", "X-high", "Max"];
const AGENTS = {
  claude: { name: "Claude", av: "claude", models: ["Fable", "Opus", "Sonnet", "Haiku"], efforts: EFFORTS },
  work: { name: "Claude Work", av: "claude", models: ["Fable", "Opus", "Sonnet", "Haiku"], efforts: EFFORTS },
  codex: { name: "Codex", av: "codex", models: ["gpt-6-astra", "gpt-6-astra-mini"], efforts: EFFORTS.slice(0, 4) },
};
const START = () => [
  { agent: "claude", model: "Sonnet", effort: "High" },
  { agent: "work", model: "Opus", effort: "High", out: "Out until 15:53" },
  { agent: "codex", model: "gpt-6-astra", effort: "High" },
];
const MAX = 3;
const q = new URLSearchParams(location.search);
let list = q.has("empty") ? [] : START();
let auto = !q.has("off");
let view = q.get("view") || "profile";
let draft = null; // { at: index or null for a new one, agent, model, effort }

const av = (id, size = "av--sm") => {
  const x = window.AVATARS[AGENTS[id].av];
  return `<span class="av ${size} av--pic" style="${x.style}"><img alt="" draggable="false" src="${x.src}"></span>`;
};
const words = (f) => `<b>${AGENTS[f.agent].name}</b><span>${f.model} · ${f.effort}</span>`;

function card() {
  $("#fbk").innerHTML = `<h3>Fallbacks</h3>
    ${list.length ? `<ol class="fbk">${list.map((f, i) => `<li class="fbk-row${draft?.at === i ? " is-open" : ""}" data-i="${i}">
      <button class="fbk-grip" type="button" title="Reorder" aria-label="Reorder ${AGENTS[f.agent].name}">${I("grip")}</button>
      <button class="fbk-go" type="button" data-edit="${i}" aria-haspopup="dialog">${av(f.agent)}<span class="fbk-t">${words(f)}</span></button>
      ${f.out ? `<span class="fbk-out">${f.out}</span>` : ""}
      <button class="icon-btn" type="button" data-remove="${i}" title="Remove" aria-label="Remove ${AGENTS[f.agent].name}">${I("x")}</button></li>`).join("")}</ol>` : `<p class="fbk-none">No fallbacks yet.</p>`}
    ${list.length < MAX ? `<button class="btn btn--line btn--sm fbk-add" type="button" data-add aria-haspopup="dialog">${I("plus")}Add fallback</button>` : ""}
    ${list.length ? `<label class="switch"><b>Switch automatically</b><input type="checkbox" data-auto ${auto ? "checked" : ""}><span class="track"></span></label>` : ""}`;
}

function thread() {
  const next = list.find((f) => !f.out);
  const who = next && AGENTS[next.agent].name;
  const to = next && (next.agent === "claude" ? `Claude ${next.model}` : who);
  const from = next?.agent === "claude" ? "Claude Opus" : "Claude";
  const why = `${from} hit the weekly limit, which resets Wed at 03:53.`;
  $("#mk-thread").innerHTML = `<section class="card post">
    <h2 class="post-title">Cut dead tests from core-api</h2>
    <div class="mk-cmt">${av("claude")}<div><b>Claude finch</b><p>The billing tests are gone. Next are the 14 pricing tests no job runs.</p></div></div>
    ${next && auto
      ? `<div class="fbk-line">${I("sync")}<span>${why} <b>${to} took over at 14:02.</b></span><button class="btn btn--line btn--sm" type="button">Switch back</button></div>
         <div class="mk-cmt">${av(next.agent)}<div><b>${next.agent === "claude" ? "Claude finch" : who}</b><p>Removed the 14 pricing tests. Running the rest of the suite now.</p></div></div>`
      : `<div class="err-box" role="alert"><div class="err-box-head">${I("alert")}<span><b>Usage limit</b><small>${why}</small></span></div>
         <div class="err-box-acts">${next ? `<button class="btn btn--dark btn--sm" type="button">Continue with ${to}</button>` : ""}<button class="btn btn--line btn--sm" type="button">${I("sync")}Retry</button><button class="btn btn--line btn--sm" type="button">Dismiss</button></div></div>`}
  </section>`;
}

const seg = (key, all, on) => `<div class="seg" role="group" aria-label="${key}">${all.map((x) => `<button type="button" data-set="${key}" data-v="${x}" class="${x === on ? "is-on" : ""}" aria-pressed="${x === on}">${x}</button>`).join("")}</div>`;
const pick = (label, key, face) => `<button class="run-row" type="button" data-menu="${key}"><span class="run-lbl">${label}</span><span class="run-val">${face}${I("caret")}</span></button>`;
function panel(menu = "") {
  const pop = $("#fbk-pop");
  pop.hidden = !draft;
  if (!draft) return;
  const a = AGENTS[draft.agent];
  const options = menu === "agent" ? Object.entries(AGENTS).map(([id, x]) => [id, `${av(id, "av--xs")}<span class="fb-nm">${x.name}</span>`]) : a.models.map((m) => [m, `<span class="fb-nm">${m}</span>`]);
  pop.innerHTML = `<div class="fb-list">${menu
    ? options.map(([v, face]) => `<button class="fb-row fb-row--one" type="button" data-set="${menu}" data-v="${v}">${face}<span class="fb-on">${draft[menu] === v ? I("check") : ""}</span></button>`).join("")
    : `${pick("Agent", "agent", `${av(draft.agent, "av--xs")}<span class="opt-v">${a.name}</span>`)}${pick("Model", "model", `<span class="opt-v">${draft.model}</span>`)}
       <div class="run-row"><span class="run-lbl">Effort</span>${seg("effort", a.efforts, draft.effort)}</div>
       ${draft.at === null ? `<div class="fbk-acts"><button class="btn btn--dark btn--sm" type="button" data-save>Add</button></div>` : ""}`}</div>`;
}
function openAt(el) {
  const r = el.getBoundingClientRect();
  const pop = $("#fbk-pop");
  const w = Math.min(360, innerWidth - 16);
  pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + scrollY + 6}px`;
  panel();
}
function draw() {
  card();
  thread();
  $("#mk-profile").hidden = view !== "profile";
  $("#mk-thread").hidden = view !== "thread";
  document.querySelectorAll(".mk button").forEach((b) => b.classList.toggle("is-on", b.dataset.view === view));
}

document.addEventListener("click", (e) => {
  const on = (s) => e.target.closest(s);
  let b;
  if ((b = on("[data-view]"))) { view = b.dataset.view; draft = null; panel(); draw(); scrollTo(0, 0); return; }
  if ((b = on("[data-menu]"))) return panel(b.dataset.menu);
  if ((b = on("[data-set]"))) {
    const { set, v } = b.dataset;
    draft[set] = v;
    const a = AGENTS[draft.agent];
    if (set === "agent" && !a.models.includes(draft.model)) draft.model = a.models[0];
    if (!a.efforts.includes(draft.effort)) draft.effort = "High";
    if (draft.at !== null) {
      const { at, ...f } = draft;
      list[at] = { ...f, ...(f.agent === "work" ? { out: "Out until 15:53" } : {}) };
      draw();
    }
    return panel();
  }
  if (on("[data-save]")) { const { at, ...f } = draft; list.push({ ...f, ...(f.agent === "work" ? { out: "Out until 15:53" } : {}) }); draft = null; panel(); return draw(); }
  if (on("#fbk-pop")) return;
  if ((b = on("[data-remove]"))) { list.splice(+b.dataset.remove, 1); draft = null; panel(); return draw(); }
  if ((b = on("[data-edit]"))) { const i = +b.dataset.edit; draft = draft?.at === i ? null : { at: i, ...list[i] }; draw(); return draft ? openAt($(`[data-i="${i}"]`)) : panel(); }
  if ((b = on("[data-add]"))) { draft = draft ? null : { at: null, agent: "codex", model: "gpt-6-astra", effort: "High" }; return draft ? openAt(b) : panel(); }
  if (draft) { draft = null; panel(); draw(); }
  if (on("a[href]")) e.preventDefault();
});
document.addEventListener("change", (e) => { if (e.target.matches("[data-auto]")) { auto = e.target.checked; thread(); } });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && draft) { draft = null; panel(); draw(); }
  const g = e.target.closest?.(".fbk-grip");
  const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!g || !d) return;
  e.preventDefault();
  const i = +g.parentNode.dataset.i, j = i + d;
  if (!list[j]) return;
  [list[i], list[j]] = [list[j], list[i]];
  draw();
  $(`[data-i="${j}"] .fbk-grip`).focus();
});
document.addEventListener("pointerdown", (e) => {
  const g = e.target.closest(".fbk-grip");
  if (!g) return;
  e.preventDefault();
  const row = g.parentNode, i = +row.dataset.i, h = row.offsetHeight + 2, y = e.clientY;
  draft = null; panel();
  row.classList.add("is-drag");
  let j = i;
  const move = (ev) => {
    const dy = Math.max(-i * h, Math.min((list.length - 1 - i) * h, ev.clientY - y));
    j = i + Math.round(dy / h);
    row.style.transform = `translateY(${dy}px)`;
    document.querySelectorAll(".fbk-row").forEach((r, k) => { if (k !== i) r.style.transform = k > i && k <= j ? `translateY(${-h}px)` : k < i && k >= j ? `translateY(${h}px)` : ""; });
  };
  const end = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    list.splice(j, 0, list.splice(i, 1)[0]);
    draw();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
});
draw();
if (q.has("add")) $("[data-add]")?.click();
if (q.has("edit")) $(`[data-edit="${q.get("edit")}"]`)?.click();
