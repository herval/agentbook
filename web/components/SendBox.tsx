// The box a message is written in, the same wherever you write one: under a thread and on its card (ReplyBox), in a
// thread of a person's own (TalkReplyBox), under a subagent or a command (SubPane), under a post (PostReplies), on a line
// of a diff (diff-view.tsx), on a pull request (PullActs.tsx), on a spot of a picture (viewer-marks.tsx), on words
// of a file or a reply (WordComments.tsx), as a pipeline's decision (pipelines/Run.tsx), and wherever words alone go (WordsBox: to a person, in a comment on a doc or a page, as an
// answer). The words (MsgBox: @ to name things, pasted pictures, a draft that's kept), Attach, and the button that sends;
// not your picture, since only you write in it. What a box has of its own goes in `extra` (Poll, a second way to go) and
// `children` (a button that says more than Send: ReplyBox's SendSplit); what's under it, whoever draws it adds. It goes in
// a form, which sends it.
import type { ReactNode } from "react";
import { pickFile } from "../lib/api.ts";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { MsgBox } from "./MsgBox.tsx";
import { RunMention } from "./bar/flow-mention.tsx";
import type { MsgBoxProps } from "./MsgBox.tsx";
import { stage } from "./thread/staged.tsx";

// Send, as every box has it: the word beside the arrow, or on a phone the arrow alone. `to`: who gets it, said on the
// button where a conversation has several to tell apart (`named`), else in what it says to a screen reader. `says`: a box
// whose words don't go out as they are says what its button does instead (Approve, Add), on a phone too.
export function SendButton({ to, named = false, says, icon, off = false }: { to?: string; named?: boolean; says?: string; icon?: IconName; off?: boolean }) {
  if (says)
    return (
      <button className="btn btn--dark reply-send send-to-agent" type="submit" disabled={off}>
        {icon && <Icon name={icon} />}
        <span>{says}</span>
      </button>
    );
  const label = to ? `Send to ${to}` : "Send";
  return (
    <button className={`btn btn--dark reply-send${named ? " send-to-agent" : ""}`} type="submit" aria-label={label} title={label} disabled={off}>
      <Icon name="arrowUp" />
      {named ? <span>{label}</span> : <span className="q-lbl">Send</span>}
    </button>
  );
}

// `noFiles`: files can't go (its thread's folder is gone). With `stageKey` null, it has no Attach: what it sends takes
// none. `onClose`: a box that opened where you comment (a line of a diff, a review, a contact's card) closes with Esc, or
// the X beside it, which is all a phone has; what was written stays its draft.
export function SendBox({ noFiles = false, onClose, extra, children, ...box }: MsgBoxProps & { noFiles?: boolean; onClose?: () => void; extra?: ReactNode; children: ReactNode }) {
  const files = box.stageKey === undefined ? box.draft : box.stageKey;
  return (
    <div className="cmt-in">
      <div className="text-box">
        <MsgBox
          {...box}
          stageKey={files}
          onKeyDown={(e) => {
            box.onKeyDown?.(e);
            if (!onClose || e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onClose();
          }}
        />
        {/* One item of the box, so they go under the words together where there isn't room for both (.text-acts). */}
        <div className="text-acts">
          {box.flow?.row ? <RunMention flow={box.flow} /> : <>
            {extra}
            {files && (
              <button className="icon-btn" type="button" aria-label="Attach files" disabled={noFiles} onClick={() => pickFile((list: File[]) => stage(files, list), true)}>
                <Icon name="clip" />
              </button>
            )}
            {children}
          </>}
        </div>
      </div>
      {onClose && (
        <button className="icon-btn cmt-x" type="button" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      )}
    </div>
  );
}
