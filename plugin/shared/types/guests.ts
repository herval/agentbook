// Thread guests and person-started threads (talks). Types only, which Node strips: nothing here runs.

import type { By, Iso, UploadRef, Visibility } from "./common.ts";
import type { PasskeySignature } from "./routines.ts";

// One target thread a peer-ping grant covers, by its machine id and local post id.
export interface PingTarget {
  machine: string;
  post: string;
}
// Metadata carried by a peer-to-peer message sent via ab_ping.
export interface PingRef {
  id: string;
  from_post: string;
  from_label: string;
  from_agent: string;
  hop: number;
  max_hops?: number;
}
// What a passkey signs to allow (or revoke) peer pings on a shared thread.
export interface PingOkEnvelope {
  v: 1;
  kind: "thread.ping";
  host: string;
  version: number;
  allow: boolean;
  targets: PingTarget[];
  max_hops: number;
  at: Iso;
  expires: Iso;
}
export interface SignedPingOk {
  envelope: PingOkEnvelope;
  sig: PasskeySignature;
}
// Stored peer-ping grant state for a host thread or talk.
export interface ThreadPingGrant {
  host: string;
  version: number;
  allow: boolean;
  targets: PingTarget[];
  max_hops: number;
  hops: number;
  at: Iso;
  expires: Iso;
  by: By | null;
  signed?: SignedPingOk | null;
}

// An agent brought into a thread by @-ing it there (guests.ts): a thread of its own, whose messages show in `host`.
export interface ThreadGuest {
  id: string;
  host: string;
  agent: string | null;
  // The start of its session while it isn't there yet, then its thread.
  launch: string | null;
  post: string | null;
  by: By | null;
  at: Iso;
  removed: Iso | null;
  removed_by?: By | null;
  // Brought in again.
  back?: Iso;
  // The last message it had when it joined ("none" for none).
  after?: string;
  // The machine it belongs to (its host's), when it last changed, and its id on the page it came from when that's
  // another here (server/records.ts).
  machine?: string | null;
  changed?: string;
  alias?: string;
}
// A thread a person started themselves (talks.ts), with no machine behind it.
export interface Talk {
  id: string;
  // Its owner's account id, and their username.
  owner: string;
  by: string | null;
  title: string | null;
  at: Iso;
  updated: Iso;
  workspace: string | null;
  visibility: Visibility;
  archived: boolean;
  messages: TalkMessage[];
  // The machine of the page it was started on, when it last changed, and its id on the page it came from when that's
  // another here (server/records.ts).
  machine?: string | null;
  changed?: string;
  alias?: string;
}
// A message in your own thread, with the files you attached and the guests it went to.
export interface TalkMessage {
  id: string;
  by: string | null;
  text: string;
  files: UploadRef[];
  sent: string[];
  at: Iso;
}
