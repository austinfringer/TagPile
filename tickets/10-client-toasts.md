# 10 — Client: toast notifications

**Depends on:** nothing.

## Goal

Add a small, app-wide toast system. It shows short messages, for example "Queued Auto-tag on 12 files". The app has no toast system now. Do not add a dependency.

## Files

- Create `client/src/lib/toast.svelte.ts` and `client/src/lib/toast.svelte.test.ts`
- Create `client/src/lib/Toasts.svelte` and `client/src/lib/Toasts.test.ts`
- Edit `client/src/App.svelte` (mount `<Toasts />` next to `<ContextMenu />`)

## Steps

### 1. `toast.svelte.ts`

```ts
export type ToastKind = 'info' | 'success' | 'error';
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

let list = $state<Toast[]>([]);
let nextId = 1;

export const TOAST_MS = 4000;

export function toasts(): Toast[] {
  return list;
}

/** Shows a toast and hides it after `ms`. Returns its id. */
export function showToast(message: string, kind: ToastKind = 'info', ms = TOAST_MS): number;

export function dismissToast(id: number): void;
```

- `showToast` appends the toast. It calls `setTimeout(() => dismissToast(id), ms)`. It keeps at most 5 toasts, and drops the oldest one first.
- Follow the module-level `$state` pattern of `selection.svelte.ts`.

### 2. `Toasts.svelte`

- A fixed container at the bottom-right of the screen, with `z-index: 300` (above the context menu, which is at 200).
- The container has `aria-live="polite"` and `role="status"`.
- Each toast is a row with the message and a close button (`aria-label="Dismiss"`). An `error` toast uses `$color-error` for its text. A `success` toast uses `$color-ok` for its left border. Other colors come from `_variables.scss` (`$color-panel-bg`, `$color-text-strong`).
- Use `@use '../styles/variables' as *;`.
- Note: `TagPage.svelte` has a `.sticky-error` at the bottom-right too. Stack the toasts above it: use `bottom: 64px`, or put the toast column on the left of it. Pick one and write the reason in the summary of your PR.

## Tests

- `toast.svelte.test.ts` (with `vi.useFakeTimers()`):
  - `showToast` adds a toast, and the toast is gone after `TOAST_MS`.
  - `dismissToast` removes the toast at once.
  - When you add a 6th toast, the 1st one goes.
- `Toasts.test.ts`:
  - After `showToast('Hello')`, the text is in the document.
  - A click on "Dismiss" removes it.
  - Call `cleanup()` in `afterEach`, and clear the remaining toasts.

## Done when

`npm run ci` passes.
