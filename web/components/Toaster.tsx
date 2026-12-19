// The message at the foot of the screen. It's a popover, so it shows over a modal too: one open is in the browser's top
// layer, where nothing on the page reaches, whatever its z-index.
import { hideToast, useToast } from "../lib/toast.ts";

const onTop = (el: HTMLDivElement | null) => {
  if (el?.isConnected && !el.matches(":popover-open")) el.showPopover?.();
};

export function Toaster() {
  const t = useToast((s) => s.toast);
  if (!t) return null;
  return (
    <div className="toast" popover="manual" role="status" ref={onTop} key={t.n}>
      {t.message}
      {t.action && (
        <>
          {" "}
          <button
            type="button"
            className="toast-act"
            onClick={() => {
              hideToast();
              t.action.run();
            }}
          >
            {t.action.label}
          </button>
        </>
      )}
    </div>
  );
}
