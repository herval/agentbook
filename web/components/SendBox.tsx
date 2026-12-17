// The box a message is written in, the same wherever you write one: under a thread and on its card, in a thread of a
// person's own, under a subagent or a command, and to every thread of a group. The words (MsgBox: @ to name things,
// pasted pictures, a draft that's kept), Attach, and the button that sends. What a box has of its own goes in `extra`
// (Poll) and `children` (a button that says more than Send: ReplyBox's SendSplit); what's under it, whoever draws it
// adds. It goes in a form, which sends it.
import type { ReactNode } from "react";
import { pickFile } from "../lib/api.ts";
import { YouAvatar } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import { MsgBox } from "./MsgBox.tsx";
import type { MsgBoxProps } from "./MsgBox.tsx";
import { stage } from "./thread/staged.tsx";

// Send, as every box has it: the word beside the arrow, or on a phone the arrow alone. `to`: who gets it, said on the
// button where a conversation has several to tell apart (`named`), else in what it says to a screen reader.
export function SendButton({ to, named = false, off = false }: { to?: string; named?: boolean; off?: boolean }) {
  const label = to ? `Send to ${to}` : "Send";
  return (
    <button className={`btn btn--dark reply-send${named ? " send-to-agent" : ""}`} type="submit" aria-label={label} title={label} disabled={off}>
      <Icon name="arrowUp" />
      {named ? <span>{label}</span> : <span className="q-lbl">Send</span>}
    </button>
  );
}

// `face`: your picture beside it. `noFiles`: files can't go (its thread's folder is gone). With `stageKey` null, it has
// no Attach: what it sends takes none.
export function SendBox({ face = true, noFiles = false, extra, children, ...box }: MsgBoxProps & { face?: boolean; noFiles?: boolean; extra?: ReactNode; children: ReactNode }) {
  const files = box.stageKey === undefined ? box.draft : box.stageKey;
  return (
    <div className="cmt-in">
      {face && <YouAvatar />}
      <div className="text-box">
        <MsgBox {...box} stageKey={files} />
        {/* One item of the box, so they go under the words together where there isn't room for both (.text-acts). */}
        <div className="text-acts">
          {extra}
          {files && (
            <button className="icon-btn" type="button" aria-label="Attach files" disabled={noFiles} onClick={() => pickFile((list: File[]) => stage(files, list), true)}>
              <Icon name="clip" />
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
