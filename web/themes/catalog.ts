// Artwork names and colors live in catalog.json so the web build can package exactly the
// referenced icons without loading client code. Saved choices use stable ids, never labels.
import type { ThemeId } from "../../plugin/shared/themes.ts";
import catalog from "./catalog.json" with { type: "json" };

function type(heading: string, body: string, mono: string, weight: number, size: number, radius: number, small: number, form: string) {
  return { heading, body, mono, weight, size, radius, small, form };
}
const fonts = {
  round: type("Outfit", "Nunito Sans", "Geist Mono", 810, 22, 24, 16, "round"),
  mono: type("Space Grotesk", "Geist", "Geist Mono", 700, 22, 2, 2, "mono"),
  receipt: type("IBM Plex Mono", "DM Sans", "IBM Plex Mono", 600, 20, 1, 3, "receipt"),
  stamp: type("Source Serif 4", "IBM Plex Sans", "IBM Plex Mono", 700, 25, 0, 1, "stamp"),
  note: type("Source Serif 4", "DM Sans", "Geist Mono", 630, 24, 16, 7, "note"),
  terminal: type("IBM Plex Mono", "Geist Mono", "Geist Mono", 600, 20, 3, 2, "terminal"),
};

export type Edition = Omit<(typeof catalog)[number], "id" | "font"> & {
  id: Exclude<ThemeId, "original">;
  font: ReturnType<typeof type>;
};

export const editions: Edition[] = catalog.map(({ font, ...entry }) => ({
  ...entry,
  id: entry.id as Edition["id"],
  font: fonts[font],
}));

// Original uses the existing app styles and icons.
export function findEdition(id?: string): Edition | undefined {
  return editions.find((e) => e.id === id);
}
