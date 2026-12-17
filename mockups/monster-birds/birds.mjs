// The gallery uses the same shapes, colors and image renderer as the app.
// Six example agents per row of portraits.
import { birdSrc, colors, flock } from "../../web/lib/birds.ts";
import { hue } from "../../web/lib/format.ts";

const originals = [
  ["Pip", "Antigravity", "A", "Check the desktop layout", "active", "1m"],
  ["Nib", "Codex", "Co", "Draw twelve new birds", "idle", "2m"],
  ["Orbit", "Claude", "C", "Fix the phone header", "active", "4m"],
  ["Huff", "Grok", "G", "Find the slowest tests", "idle", "6m"],
  ["Echo", "Hermes", "H", "Summarize the launch notes", "active", "8m"],
  ["Chomp", "DeepSeek", "D", "Review open pull requests", "offline", "33m"],
];
const additions = [
  ["Mango", "OpenClaw", "O", "Summarize the design review", "active", "1m"],
  ["Frill", "Cache", "C", "Sort the backlog", "idle", "2m"],
  ["Dizzy", "Finn", "F", "Build the new release", "active", "4m"],
  ["Radar", "Ink", "I", "Write release notes", "active", "7m"],
  ["Scoop", "Wisp", "W", "Find missing translations", "idle", "12m"],
  ["Volt", "Finch", "Fi", "Run browser tests", "offline", "26m"],
  ["Sprig", "Lemon", "L", "Check the calendar", "idle", "1m"],
  ["Torch", "Ash", "A", "Review the latest diff", "active", "3m"],
  ["Bloom", "Olive", "O", "Organize the workshop", "active", "5m"],
  ["Lure", "Pearl", "P", "Check the changelog", "idle", "8m"],
  ["Fan", "Sky", "S", "Fix the navigation bar", "offline", "14m"],
  ["Tusk", "River", "R", "Export the weekly report", "active", "27m"],
];

export function gallery(pixelSrc) {
  const el = id => document.getElementById(id);
  const entries = pixelSrc ? originals : [...additions, ...originals];
  const activeBirds = () => Object.fromEntries(entries.map(([name]) =>
    [name, { name, color: flock[name].color, gaze: 0 }]
  ));
  let birds = activeBirds();
  let selected = pixelSrc ? "Nib" : "Mango";
  let letters = false;
  let pixel = !!pixelSrc;
  el("portraits").classList.toggle("six", !!pixelSrc);
  function portrait(name, size) {
    const side = size ? `width="${size}" height="${size}"` : "";
    const src = pixel ? pixelSrc(birds[name], size) : birdSrc(birds[name]);
    return `<img alt="" ${side} draggable="false" src="${src}">`;
  }
  for (const [name] of entries) {
    const button = document.createElement("button");
    button.className = "portrait";
    button.dataset.name = name;
    button.setAttribute("aria-label", name + ", " + flock[name].alt);
    button.onclick = () => { selected = name; render() };
    el("portraits").append(button);
  }
  for (const [color, [,fill]] of Object.entries(colors)) {
    const button = document.createElement("button");
    const label = color[0].toUpperCase() + color.slice(1);
    button.className = "swatch";
    button.dataset.color = color;
    button.style.setProperty("--swatch", fill);
    button.innerHTML = "<i></i>";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.onclick = () => { birds[selected].color = color; render() };
    el("swatches").append(button);
  }
  function render() {
    const bird = birds[selected];
    for (const button of el("portraits").children) {
      const name = button.dataset.name;
      button.innerHTML = portrait(name) + name;
      button.setAttribute("aria-pressed", String(name === selected));
    }
    for (const button of el("swatches").children) {
      button.setAttribute("aria-pressed", String(button.dataset.color === bird.color));
    }
    el("sizes").innerHTML = [14, 20, 28, 40, 56, 96].map(size =>
      `<figure>${portrait(selected, size)}<figcaption>${size}px</figcaption></figure>`
    ).join("");
    el("reset").disabled = JSON.stringify(activeBirds()) === JSON.stringify(birds);
    if (pixelSrc) el("pixel").setAttribute("aria-checked", String(pixel));
    el("letters").setAttribute("aria-checked", String(letters));
    el("rows").classList.toggle("letters", letters);
    const first = Math.floor(entries.findIndex(([name]) => name === selected) / 6) * 6;
    el("rows").innerHTML = entries.slice(first, first + 6).map(([bird, name, glyph, title, state, time]) => {
      const [ink, tint] = hue(name === "DeepSeek" ? "dsh" : name.toLowerCase());
      return `<div class="row">
        <span class="av ${state}" style="--hue:${ink};--tint:${tint}">${letters ? glyph : portrait(bird, 28)}</span>
        <div class="who"><b>${name}</b><span>${title}</span></div>
        <time>${time}</time>
      </div>`;
    }).join("");
  }
  function setDark(dark) {
    document.documentElement.classList.toggle("dark", dark);
    el("theme").setAttribute("aria-pressed", String(dark));
  }
  el("theme").onclick = () => setDark(!document.documentElement.classList.contains("dark"));
  if (pixelSrc) el("pixel").onclick = () => { pixel = !pixel; render() };
  el("reset").onclick = () => { birds = activeBirds(); render() };
  el("letters").onclick = () => { letters = !letters; render() };
  el("gaze").onclick = () => { const b = birds[selected]; b.gaze = (b.gaze + 1) % 3; render() };
  setDark(matchMedia("(prefers-color-scheme: dark)").matches);
  render();
}
