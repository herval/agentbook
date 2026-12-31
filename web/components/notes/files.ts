// A doc's own files (files/flow.svg, uploaded to it or imported with it), and the web's pictures in it: where each is.

// A file of the doc's at its address; anything else as it is, the web's and this page's only.
export function docSrc(id: string, src: string): string {
  const own = /^files\/([\w.-]+)$/.exec(src || "");
  if (own) return `/api/notes/${encodeURIComponent(id)}/files/${encodeURIComponent(own[1])}`;
  return /^(https?:\/\/|\/api\/files\/)/i.test(src || "") ? src : "";
}
// A picture from the web is read through agentbook, as in any markdown here, so its site never learns who's looking.
export const notePic = (id: string, url: string) => `/api/notes/${encodeURIComponent(id)}/pic?url=${encodeURIComponent(url)}`;
export const figureKey = (id: string, file: string) => `note:${id}/${file}`;
