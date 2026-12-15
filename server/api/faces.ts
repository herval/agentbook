// The face of a page, a group or a note: its emoji, or a picture in its place, as an agent's or a person's avatar
// (api/agents.ts, api/people.ts). The same menu sets it (web/components/agents/AvatarPicker.tsx): a picture (the
// request's body, an image/* type), an emoji ({ emoji }: the picture goes), or back to its emoji ({ avatar: null }).
// A picture is kept in the avatars folder (avatars.ts) and goes with its record as its hash (`picture`); a page of
// yours that hasn't its bytes asks your other pages for them as it's first shown (api/mesh.ts, pictureFromPages).

import { hasPicture, prunePictures, savePicture } from "../avatars.ts";
import type { Avatar, Group, Note, Page, Picture } from "../../plugin/shared/types.ts";
import { commit } from "../core/state.ts";
import { fail, ok, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import { viewerName } from "../core/refs.ts";
import { allAgents, avatarFrom, sendPicture } from "./agents.ts";
import { pageOr404 } from "./pages.ts";
import { byYou, groupOr404 } from "./groups.ts";
import { noteOr404 } from "./notes.ts";

type Rec = Page | Group | Note;
type Kind = {
  // The record, as the request may see it (`set`: change its face), or a 404 or a 403 sent.
  of: (req: Req, res: Res, id: string, set: boolean) => Rec | undefined;
  picture: (r: Rec, picture: Picture | null) => void;
  emoji: (req: Req, r: Rec, emoji: string) => void;
};
const KINDS: Record<string, Kind> = {
  pages: {
    of: (req, res, id, set) => pageOr404(req, res, id, set ? "edit" : "view"),
    picture: (r, picture) => commit({ t: "page.picture", pid: r.id, picture }),
    emoji: (req, r, emoji) => commit({ t: "page.write", pid: r.id, emoji, by: { user: viewerName(req) }, summary: "Changed its icon", hand: true }),
  },
  groups: {
    of: (req, res, id, set) => groupOr404(req, res, id, set ? "own" : "see"),
    picture: (r, picture) => commit({ t: "group.picture", gid: r.id, picture }),
    emoji: (req, r, emoji) => commit({ t: "group.edit", gid: r.id, emoji, by: byYou(req) }),
  },
  notes: {
    of: (req, res, id, set) => noteOr404(req, res, id, set ? "edit" : "view"),
    picture: (r, picture) => commit({ t: "note.picture", nid: r.id, picture }),
    emoji: (req, r, emoji) => commit({ t: "note.write", nid: r.id, emoji, by: { user: viewerName(req) }, hand: true }),
  },
};

// Your other pages, asked for a picture's bytes (api/mesh.ts). -> them, or null.
let pictureFrom: (pic: Avatar) => Promise<Buffer | null> = async () => null;
export const startFaces = (pictures: (pic: Avatar) => Promise<Buffer | null>) => void (pictureFrom = pictures);
// Not asked again for 10 minutes after none had it.
const missing = new Map<string, number>();
async function fetched(pic: Picture): Promise<void> {
  if (hasPicture(pic) || Date.now() - (missing.get(pic.image) || 0) < 10 * 60e3) return;
  const buf = await pictureFrom(pic).catch((): null => null);
  try {
    const got = buf && savePicture(buf);
    if (got?.image === pic.image) return void missing.delete(pic.image);
  } catch {}
  missing.set(pic.image, Date.now());
}

for (const [kind, k] of Object.entries(KINDS)) {
  // Its picture, for anyone who sees it. Its address changes with the picture (?v=), so the browser keeps it.
  route("GET", `/api/${kind}/:id/avatar`, async (req, res, { params, query }) => {
    const r = k.of(req, res, params.id, false);
    if (!r) return;
    if (r.picture) await fetched(r.picture);
    sendPicture(res, r.picture, query.get("v"));
  });
  route("POST", `/api/${kind}/:id/avatar`, async (req, res, { params }) => {
    const r = k.of(req, res, params.id, true);
    if (!r) return;
    const avatar: Avatar | null | undefined = await avatarFrom(req, res);
    if (avatar === undefined) return;
    if (avatar?.emoji) k.emoji(req, r, str(avatar.emoji, 16));
    k.picture(r, avatar?.image ? { image: avatar.image, type: avatar.type } : null);
    prunePictures(allAgents());
    ok(res, { picture: r.picture || null, emoji: r.emoji });
  });
}
