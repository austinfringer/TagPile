export type ToastKind = 'info' | 'success' | 'error';
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

const MAX_TOASTS = 5;

const list = $state<Toast[]>([]);
let nextId = 1;

export const TOAST_MS = 4000;

export function toasts(): Toast[] {
  return list;
}

/** Shows a toast and hides it after `ms`. Returns its id. */
export function showToast(message: string, kind: ToastKind = 'info', ms = TOAST_MS): number {
  const id = nextId++;
  list.push({ id, message, kind });
  if (list.length > MAX_TOASTS) list.splice(0, list.length - MAX_TOASTS);
  setTimeout(() => dismissToast(id), ms);
  return id;
}

export function dismissToast(id: number): void {
  const index = list.findIndex((t) => t.id === id);
  if (index >= 0) list.splice(index, 1);
}
