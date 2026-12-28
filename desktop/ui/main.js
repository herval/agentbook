// The app's own screens: what the app says to show (Screen in src/model.rs), and which button was pressed.
const tauri = window.__TAURI_INTERNALS__;
const $ = (id) => document.getElementById(id);
const main = document.querySelector("main");

function button({ id, name }, i) {
  const b = document.createElement("button");
  b.textContent = name;
  if (!i) b.className = "main";
  b.onclick = () => press(id);
  return b;
}
function row({ id, name, note }) {
  const b = document.createElement("button");
  const [n, s] = [document.createElement("b"), document.createElement("span")];
  n.textContent = name;
  s.textContent = note;
  b.append(n, s, document.createElement("i"));
  b.onclick = () => press(id);
  return b;
}
function press(id) {
  tauri.invoke("press", { id });
}

let shown = "";
function show(s) {
  // The same again keeps the focus where it is.
  if (JSON.stringify(s) === shown) return;
  shown = JSON.stringify(s);
  $("mark").src = `themes/${s.theme}.png`;
  $("mark").onerror = () => ($("mark").src = "themes/cutout.png");
  for (const id of ["title", "big", "text"]) $(id).textContent = s[id];
  $("rows").replaceChildren(...s.rows.map(row));
  $("buttons").replaceChildren(...s.buttons.map(button));
  main.classList.toggle("busy", s.busy);
  main.hidden = !s.title;
  // Enter presses the first, but restarts nobody's PC or Linux.
  if (!["linux/restart", "linux/end"].includes(s.buttons[0]?.id)) document.querySelector("#rows button, #buttons button.main")?.focus({ focusVisible: false });
}

await tauri.invoke("plugin:event|listen", { event: "screen", target: { kind: "Any" }, handler: tauri.transformCallback((e) => show(e.payload)) });
show(await tauri.invoke("screen"));
