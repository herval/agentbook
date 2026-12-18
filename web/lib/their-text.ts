// Text someone on another agentbook wrote: its pictures become links, so nothing loads from an address they picked.
export const unpictured = (v: unknown): unknown =>
  typeof v === "string" ? v.replace(/!\[/g, "[") : Array.isArray(v) ? v.map(unpictured) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpictured(x)])) : v;
