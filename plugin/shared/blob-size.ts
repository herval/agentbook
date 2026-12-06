// How big a file's bytes may be for a page to keep (a thread's file, a picture its agent saw), on the machine that sends
// them and on the page that takes them: 2 GB, or AGENTBOOK_BLOB_MAX (bytes). Each goes a piece at a time, so a page
// never holds one in memory. A file over it stays on its machine, and opens from there.
export const BLOB_MAX = Number(process.env.AGENTBOOK_BLOB_MAX) || 2 * 1024 ** 3;
// How long sending `size` bytes may take: five minutes, or long enough at 64 KB/s.
export const sendMs = (size: number) => Math.max(300e3, Math.ceil(size / 65536) * 1000);
export const mbOf = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
