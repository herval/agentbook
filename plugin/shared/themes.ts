// The app's visual identity belongs to the person. Light/dark mode follows each device.
export const THEMES = ["getaway", "cutout", "slip", "courier", "longhand", "crt", "original"] as const;
export type ThemeId = (typeof THEMES)[number];
export const DEFAULT_THEME: ThemeId = "cutout";

export function isTheme(value: unknown): value is ThemeId {
  return THEMES.some((id) => id === value);
}

// Only fall back when reading. A saved choice, including Original, always wins.
export function themeOrDefault(value: unknown): ThemeId {
  return isTheme(value) ? value : DEFAULT_THEME;
}
