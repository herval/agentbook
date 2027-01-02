import { create } from "zustand";

export interface Toast {
  message: string;
  action?: { label: string; run: () => void };
  n: number;
}
export const useToast = create<{ toast: Toast | null }>(() => ({ toast: null }));

let timer: ReturnType<typeof setTimeout> | undefined;
let n = 0;
let shown = 0;
export function toast(message: string, action?: { label: string; run: () => void }) {
  useToast.setState({ toast: { message, action, n: ++n } });
  shown = Date.now();
  clearTimeout(timer);
  timer = setTimeout(() => useToast.setState({ toast: null }), 5000);
}
// Said beside the toast an action just showed, or in one of its own: who an answer says was put on something.
export function toastAlso(message: string) {
  const now = useToast.getState().toast;
  toast(now && Date.now() - shown < 400 ? `${now.message} ${message}` : message, now && Date.now() - shown < 400 ? now.action : undefined);
}
// The file on its way up (sendFile, lib/api.ts), and how much of it has gone. A toast goes in front of it.
export const useUploading = create<{ name: string; part: number } | null>(() => null);
export const hideToast = () => useToast.setState({ toast: null });
