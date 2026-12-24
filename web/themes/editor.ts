// Built-in pages live in sandboxed frames. Only controls and dashboard defaults
// use these properties. Authored slides, cells and drawings keep their own colors.
import { findEdition } from "./catalog.ts";
import { tokens } from "./palette.ts";

const keys = ["card", "bg", "well", "ink", "ink-2", "ink-3", "line", "line-2", "ab-cta", "ab-label", "ab-mini", "ab-corner"] as const;
const name = (key: string) => `--ab-ui-${key.replace(/^ab-/, "")}`;
addEventListener("message", ({ source, data }) => {
  if (source !== parent || data?.agentbook !== 1 || data.type !== "theme" || typeof data.edition !== "string") return;
  const root = document.documentElement;
  const edition = findEdition(data.edition);
  if (!edition) {
    delete root.dataset.edition;
    for (const k of keys) root.style.removeProperty(name(k));
    return;
  }
  const t = tokens(edition, data.theme === "dark");
  for (const k of keys) root.style.setProperty(name(k), t[k]);
  root.dataset.edition = edition.id;
});
