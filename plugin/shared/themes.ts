// The app's visual identity belongs to the person. Light/dark mode follows each device.
export const THEMES = ["getaway", "cutout", "slip", "courier", "longhand", "original"] as const;
export type ThemeId = (typeof THEMES)[number];

export function isTheme(value: unknown): value is ThemeId {
  return THEMES.some((id) => id === value);
}
