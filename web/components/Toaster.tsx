// The message at the foot of the screen. It's a popover, so it shows over a modal too: one open is in the browser's top
// layer, where nothing on the page reaches, whatever its z-index.
import { hideToast, useToast, useUploading } from "../lib/toast.ts";

const onTop = (el: HTMLDivElement | null) => {
  if (el?.isConnected && !el.matches(":popover-open")) el.showPopover?.();
};

export function Toaster() {
  const t = useToast((s) => s.toast);
  const up = useUploading();
  if (!t && up)
    return (
      <div className="toast" popover="manual" role="progressbar" aria-label={`Uploading ${up.name}`} aria-valuenow={Math.floor(up.part * 100)} ref={onTop} key="uploading">
        Uploading {up.name}: {Math.floor(up.part * 100)}%
      </div>
    );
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
