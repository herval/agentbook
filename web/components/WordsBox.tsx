// The message box (SendBox) for words alone, where what you write goes to someone rather than to a thread of yours:
// under a key's or a bot's post, back to a person who wrote on your thread, on a contact's thread or doc, in a comment on
// a doc or a page (notes/Rail.tsx's NBox), and as your answer to a question (post/Ask.tsx).
import type { ReactNode } from "react";
import type { MsgBoxProps } from "./MsgBox.tsx";
import { SendBox, SendButton } from "./SendBox.tsx";
import { sendWords, useSending } from "./thread/ReplyBox.tsx";

// `to`: who gets it, for a screen reader. `children`: what's under the box. Its `data-…` go on its form.
export function WordsBox({ draft, placeholder, label, autoFocus, asks, flow, onKeyDown, onClose, to, send, className = "", children, ...data }: Pick<MsgBoxProps, "draft" | "placeholder" | "label" | "autoFocus" | "asks" | "flow" | "onKeyDown"> & { onClose?: () => void; to?: string; send: (text: string) => Promise<{ ok: boolean }>; className?: string; children?: ReactNode }) {
  const busy = useSending((x) => !!x[draft]);
  const go = (typed?: string) => { if (!flow?.send(typed)) void sendWords(draft, send, typed); };
  return (
    <form
      className={`cmt-form ${className}`.trim()}
      {...data}
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <SendBox flow={flow} draft={draft} stageKey={null} placeholder={placeholder} label={label} autoFocus={autoFocus} asks={asks} onKeyDown={onKeyDown} onClose={onClose} onSend={(text) => go(text)}>
        <SendButton to={to} off={busy} />
      </SendBox>
      {!flow?.row && children}
    </form>
  );
}
