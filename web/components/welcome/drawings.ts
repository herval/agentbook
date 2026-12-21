// Each app mode drawn small for the setup wizard's Mode step, in the theme's own colors (wizard.css's k-* fills): the
// layout of the screen, not what's on it. SVG markup made here from numbers only, for an <svg viewBox="0 0 200 125">.
import type { AppMode } from "../../lib/app-mode.ts";

const r = (x: number, y: number, w: number, h: number, c: string, rx = 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${c}"/>`;
const o = (x: number, y: number, rad: number, c: string) => `<circle cx="${x}" cy="${y}" r="${rad}" class="${c}"/>`;
const A = ["k-a1", "k-a2", "k-a3", "k-a4"];
const each = <T>(xs: T[], f: (x: T, j: number) => string) => xs.map(f).join("");
const n = (k: number) => Array.from({ length: k }, (_, j) => j);
const bg = r(0, 0, 200, 125, "k-bg", 0);

export const DRAWINGS: Record<AppMode, string> = {
  cards:
    bg +
    each(n(4), (j) => r(10, 12 + j * 9, 30, 4, j ? "k-faint" : "k-ink")) +
    each([[12, 52], [70, 52]], ([y, h], j) => r(52, y, 136, h, "k-card", 5) + o(62, y + 10, 5, A[j]) + r(71, y + 7, 40, 3.5, "k-ink") + r(71, y + 13, 24, 2.5, "k-faint") + r(60, y + 21, 112, 3, "k-line") + r(60, y + 27, 90, 3, "k-line") + (j ? "" : r(60, y + 35, 120, 10, "k-sun", 3))),
  compact:
    bg +
    r(22, 10, 156, 108, "k-card", 5) +
    each(n(8), (j) => {
      const y = 18 + j * 12 + (j > 2 ? 9 : 0);
      return o(32, y + 2, 2.6, A[j % 4]) + r(40, y, [70, 52, 88, 60, 76, 46, 64, 80][j], 3.5, j < 2 ? "k-ink" : "k-line") + r(150, y, 18, 3, "k-faint");
    }) +
    r(38, 51, 132, 7, "k-sun", 2),
  board:
    bg +
    each([3, 2, 1, 2], (k, c) => r(8 + c * 47.5, 10, 42, 106, "k-well", 4) + r(13 + c * 47.5, 15, 16, 3, "k-faint") + each(n(k), (j) => r(12 + c * 47.5, 24 + j * 24, 34, 20, c === 2 ? "k-sun" : "k-card", 3) + o(18 + c * 47.5, 30 + j * 24, 2.5, A[(c + j) % 4]) + r(23 + c * 47.5, 29 + j * 24, 18, 2.5, "k-ink") + r(16 + c * 47.5, 36 + j * 24, 24, 2, "k-line"))),
  inbox:
    bg +
    r(22, 10, 156, 108, "k-card", 5) +
    each(n(7), (j) => {
      const y = 19 + j * 14;
      const unread = j < 3;
      return (j ? r(30, y - 6, 140, 0.8, "k-line", 0) : "") + (unread ? o(32, y + 3, 2.4, "k-dot") : "") + o(44, y + 3, 4.5, A[j % 4]) + r(53, y, [56, 70, 44, 60, 50, 66, 40][j], 3.5, unread ? "k-ink" : "k-faint") + r(53, y + 5.5, [80, 64, 90, 72, 84, 58, 76][j], 2.5, "k-line") + r(156, y, 12, 3, "k-faint");
    }),
  pictures:
    bg +
    each(
      [
        [[10, 34], [48, 26], [78, 40]],
        [[10, 48], [62, 30], [96, 22]],
        [[10, 26], [40, 44], [88, 30]],
        [[10, 38], [52, 34], [90, 28]],
      ],
      (col, c) => each(col, ([y, h], j) => r(14 + c * 44, y, 40, h, j === 0 && c === 1 ? "k-sun" : ["k-p1", "k-p2", "k-p3", "k-p4"][(c + j) % 4], 4)),
    ),
  workbench:
    bg +
    r(0, 0, 52, 125, "k-card", 0) +
    r(52, 0, 0.8, 125, "k-line", 0) +
    each(n(7), (j) => (j === 1 ? r(4, 8 + j * 12 - 3, 44, 10, "k-well", 2) : "") + o(10, 10 + j * 12, 2.4, A[j % 4]) + r(16, 9 + j * 12, [26, 22, 30, 18, 24, 28, 20][j], 2.5, j === 1 ? "k-ink" : "k-faint")) +
    r(64, 12, 60, 4, "k-ink") +
    each(n(4), (j) => r(64, 26 + j * 16, [118, 96, 108, 80][j], 3, "k-line") + r(64, 32 + j * 16, [90, 110, 70, 100][j], 3, "k-line")) +
    r(64, 98, 124, 16, "k-card", 4),
  chat:
    bg +
    r(0, 0, 66, 125, "k-card", 0) +
    r(66, 0, 0.8, 125, "k-line", 0) +
    each(n(6), (j) => (j === 0 ? r(3, 5, 60, 18, "k-well", 3) : "") + o(13, 14 + j * 19, 5, A[j % 4]) + r(22, 10 + j * 19, [26, 32, 22, 30, 24, 28][j], 3, "k-ink") + r(22, 16 + j * 19, [36, 30, 38, 26, 34, 32][j], 2.5, "k-faint")) +
    r(76, 14, 70, 14, "k-card", 6) +
    r(118, 34, 72, 14, "k-mine", 6) +
    r(76, 54, 86, 22, "k-card", 6) +
    r(132, 82, 58, 12, "k-mine", 6) +
    r(76, 104, 114, 13, "k-card", 6),
};
