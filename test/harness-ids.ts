// The unique id a tool's answer names ("Made the artifact "01a2…" (v1…)"), for a test that goes on with what was made.
export const idIn = (text: unknown): string => /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(typeof text === "string" ? text : JSON.stringify(text ?? null))?.[0] || "";
// In a page's own JavaScript: the id of the artifact with a title (a promise), for a test that opens what the demo made.
export const pageCalled = (title: string): string => `fetch('/api/q/side').then((r) => r.json()).then((q) => Object.entries(q.records).find(([k, x]) => k.startsWith('page:') && x.title === ${JSON.stringify(title)})?.[1].id || '')`;
