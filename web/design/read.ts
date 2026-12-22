// What a design system's page works out before it draws (main.tsx): plain values, no page, so a test reads them.

import type { DesignToken } from "../../plugin/shared/design-system.ts";

// tokens.css for a shadow root: what it says of the page is of the root's host, and its themes are the host's.
export const forHost = (css: string): string =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import\b[^;]*;/gi, "")
    .replace(/@font-face\s*\{[^}]*\}/gi, "")
    .replace(/:root\b(\[[^\]]*\])?/g, (_, on) => (on ? `:host(${on})` : ":host"))
    .replace(/(^|[\s,}])((?:html)?\[data-theme[^\]]*\])/g, (_, at, on) => `${at}:host(${on.replace(/^html/, "")})`);
// Its fonts, which only a document takes.
export const facesIn = (css: string): string => (css.replace(/\/\*[\s\S]*?\*\//g, "").match(/@font-face\s*\{[^}]*\}/gi) || []).join("\n");

// The theme it's shown in: the one picked, else agentbook's own when the system has one so named, else its first.
export const chosen = (themes: string[], picked: string, host: string): string => (themes.includes(picked) ? picked : themes.find((t) => t.toLowerCase() === host) || themes[0]);

// "TabBar" is "Tab bar", "surface-raised" is "Surface raised"; a name that's all capitals, or has a digit in it, stays.
export function words(name: string): string {
  const s = name.replace(/([a-z])([A-Z][a-z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}
// A list by a key, in the order the keys first come.
export function grouped<T>(list: T[], key: (x: T) => string): [string, T[]][] {
  const by = new Map<string, T[]>();
  for (const x of list) (by.get(key(x)) || by.set(key(x), []).get(key(x))!).push(x);
  return [...by];
}
// A README's first paragraph as plain words, and whether it says more than that.
export function intro(readme: string): [string, boolean] {
  const text = readme.replace(/^\s*(?:#[^\n]*\n+)+/, "").trim();
  const [first, ...more] = text.split(/\n\s*\n/);
  if (!first || /^\s*([-*|>#]|\d+\.|```)/.test(first)) return ["", !!text];
  return [first.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim(), more.length > 0];
}
// What a component is drawn on where its preview has no ground of its own: the system's page color in that theme, by the
// names systems give one.
export function groundOf(tokens: DesignToken[], is: (t: DesignToken) => string, theme: string): string {
  const colors = tokens.filter((t) => t.type === "color");
  for (const name of [/^(bg|background|page|canvas|ground|paper)$/i, /^(surface|base)$/i, /(^|[-. ])(bg|background|page|canvas|ground|paper)([-. ](base|default|primary|page|1|0))?$/i]) {
    const t = colors.find((x) => name.test(x.path.slice(1).filter((k) => k !== "$root").join("-") || x.path[0]) || name.test(x.name));
    if (t && is(t)) return is(t);
  }
  return /dark|night|black/i.test(theme) ? "#16181d" : "#fff";
}
