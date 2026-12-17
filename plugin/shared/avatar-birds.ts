// The keys saved on agent profiles and shared between pages. The artwork lives in web/lib/birds.ts.
export const AVATAR_BIRDS = [
  "Pip", "Nib", "Orbit", "Huff", "Echo", "Chomp",
  "Mango", "Frill", "Dizzy", "Radar", "Scoop", "Volt",
  "Sprig", "Torch", "Bloom", "Lure", "Fan", "Tusk",
] as const;

export type AvatarBird = (typeof AVATAR_BIRDS)[number];
export const isAvatarBird = (value: unknown): value is AvatarBird => typeof value === "string" && (AVATAR_BIRDS as readonly string[]).includes(value);
