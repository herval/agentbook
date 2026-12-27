// The form as an agent would describe it (what ab_form would take), and the card agentbook would draw from it.
{
  const FORM = {
    title: "Winter release details",
    fields: [
      { id: "name", type: "text", label: "Release name", value: "Winter release" },
      { id: "date", type: "date", label: "Ship date", value: "2027-01-12" },
      { id: "who", type: "choice", label: "Audience", options: ["Everyone", "Beta teams", "Staff"], value: "Beta teams" },
      { id: "on", type: "several", label: "Platforms", options: ["Mac", "Windows", "Linux", "Phone"], value: ["Mac", "Windows", "Phone"] },
      { id: "cut", type: "long", label: "Leave out", placeholder: "Features to keep out of the announcement", optional: true },
      { id: "mail", type: "switch", label: "Email 1,200 teams", value: false },
    ],
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const HAND = '<svg class="i"><use href="#i-hand"></use></svg>';
  const day = (v) => new Date(`${v}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  window.mockForm = (box) => {
    const v = Object.fromEntries(FORM.fields.map((f) => [f.id, structuredClone(f.value ?? "")]));
    const field = (f) => {
      const id = `f-${f.id}`;
      const opt = f.optional ? '<span class="ask-optional">Optional</span>' : "";
      const miss = `<p class="ask-miss" data-miss="${f.id}" role="alert" hidden></p>`;
      if (f.type === "switch") return `<div class="ask-field is-wide"><label class="switch"><input type="checkbox" role="switch" data-f="${f.id}"${v[f.id] ? " checked" : ""}><span class="track"></span><b>${esc(f.label)}</b></label></div>`;
      if (f.options) return `<fieldset class="ask-field is-wide"><legend>${esc(f.label)}${opt}</legend><div class="ask-picks">${f.options.map((o) => `<button class="ask-pick" type="button" data-pick="${f.id}" data-v="${esc(o)}">${esc(o)}</button>`).join("")}</div>${miss}</fieldset>`;
      const long = f.type === "long";
      const more = `id="${id}" data-f="${f.id}" placeholder="${esc(f.placeholder || "")}"`;
      return `<div class="ask-field${long ? " is-wide" : ""}"><label for="${id}">${esc(f.label)}${opt}</label>${long ? `<textarea rows="2" ${more}></textarea>` : `<input type="${f.type}" value="${esc(v[f.id])}" ${more}>`}${miss}</div>`;
    };
    box.className = "ask";
    box.innerHTML = `<p class="ask-flag">${HAND}Asks you<span class="muted">now</span><button class="ask-skip" type="button">Skip</button></p><p class="ask-q">${esc(FORM.title)}</p><form novalidate><div class="ask-fields">${FORM.fields.map(field).join("")}</div><div class="ask-acts"><button class="btn btn--dark ask-form-send" type="submit">Send</button></div></form>`;
    const paint = () => {
      for (const b of box.querySelectorAll("[data-pick]")) {
        const on = [].concat(v[b.dataset.pick]).includes(b.dataset.v);
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", on);
      }
    };
    paint();
    box.oninput = (e) => {
      const id = e.target.dataset.f;
      if (id) v[id] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
      const m = box.querySelector(`[data-miss="${id}"]`);
      if (m) m.hidden = true;
    };
    box.onclick = (e) => {
      const b = e.target.closest("[data-pick]");
      if (e.target.closest(".ask-skip")) return done(true);
      if (!b) return;
      const f = FORM.fields.find((x) => x.id === b.dataset.pick);
      const o = b.dataset.v;
      v[f.id] = f.type === "several" ? f.options.filter((x) => (x === o) !== v[f.id].includes(x)) : o;
      box.querySelector(`[data-miss="${f.id}"]`).hidden = true;
      paint();
    };
    box.onsubmit = (e) => {
      e.preventDefault();
      let first;
      for (const f of FORM.fields) {
        if (f.optional || f.type === "switch" || String(v[f.id]).trim()) continue;
        const m = box.querySelector(`[data-miss="${f.id}"]`);
        m.textContent = f.options ? `Pick ${f.type === "several" ? "one or more" : "one"}.` : `${f.label} is empty.`;
        m.hidden = false;
        first ||= m.parentElement.querySelector("input, textarea, button");
      }
      if (first) return first.focus();
      done(false);
    };
    const done = (skipped) => {
      const say = (f) => (f.type === "switch" ? (v[f.id] ? "Yes" : "No") : f.type === "date" ? day(v[f.id]) : [].concat(v[f.id]).join(", "));
      box.className = "cmt-bub cmt-ask"; // as an answered question is today (guest-convo.tsx's Answered)
      box.innerHTML = `<b>Claude osprey <span class="via">asked you</span></b><p>${esc(FORM.title)}</p>${skipped ? '<p class="answer"><span class="muted">You skipped this</span></p>' : `<dl class="ask-said">${FORM.fields.filter((f) => say(f)).map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(say(f))}</dd>`).join("")}</dl>`}`;
      box.oninput = box.onclick = box.onsubmit = null;
    };
  };
}
