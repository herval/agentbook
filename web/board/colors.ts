// A board's colors. A fill or an ink is kept by its name (plugin/shared/board.ts), and the theme says what that looks like
// (board.css: --f-blue, --i-blue). One that's #rrggbb is itself, moved only as far as it takes to be read.

const named = (c: string): boolean => !c.startsWith("#");
function light(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const fill = (c: string): string => (named(c) ? `var(--f-${c})` : c);
export const edge = (c: string): string => (named(c) ? `var(--e-${c})` : `color-mix(in srgb,${c} 80%,var(--ink))`);
export const ink = (c: string): string => {
  if (named(c)) return `var(--i-${c})`;
  const l = light(c);
  const dark = l < 0.2 ? `color-mix(in srgb,${c} 45%,#fff)` : c;
  const bright = l > 0.5 ? `color-mix(in srgb,${c} 60%,#000)` : c;
  return dark === c && bright === c ? c : `light-dark(${bright},${dark})`;
};
// A highlighter's, as it is: what's under it is read through it.
export const marker = (c: string): string => (named(c) ? `var(--i-${c})` : c);
// The ink words are in on a fill, when they don't say.
export const on = (c: string): string => (named(c) ? "var(--ink)" : light(c) > 0.32 ? "#16181d" : "#fff");
// A section's, and a table's head and cells: a wash of it.
export const wash = (c: string, much: number): string => (c === "white" ? "var(--wash)" : `color-mix(in srgb,${fill(c)} ${much}%,transparent)`);
