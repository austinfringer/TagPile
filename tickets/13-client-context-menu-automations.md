# 13 — Client: "Automations" submenu in the context menu

**Depends on:** 08, 10. (You can do it before or after 11 and 12.)
**Read first:** `AGENTS.md`, the context menu paragraph under "Client conventions".

## Goal

On the Browse page (`/`) and on the Tag page (`/tag`), a right-click shows an **Automations ▸** entry. The entry opens a submenu that lists the automations of the active library that the user can see and that accept file selections. When the user picks one, the automation runs on the **current selection**, and a toast confirms that the job is queued.

## Files

- Create `client/src/lib/automations.svelte.ts` and `client/src/lib/automations.svelte.test.ts`
- Edit `client/src/lib/contextmenu/contextmenu.svelte.ts` and `contextmenu.svelte.test.ts`
- Edit `client/src/lib/contextmenu/ContextMenu.svelte` and `ContextMenu.test.ts`
- Edit `client/src/pages/AutomationPage.svelte` (refresh the cache after Save and Delete)

## Steps

### 1. Cache (`lib/automations.svelte.ts`)

The menu entries are built synchronously in `entriesFor`, so the automations must already be in memory.

```ts
let libraryId = $state<number | null>(null);
let list = $state<AutomationSummary[] | null>(null); // null = loading or no library
let request = 0;

/** File-accepting automations of the active library; null while loading. */
export function fileAutomations(): AutomationSummary[] | null {
  return list;
}

/** Loads the list for `id`. A newer call wins; older replies are dropped. An error gives []. */
export async function loadFileAutomations(
  id: number | null,
  fetchFn: typeof fetch = fetch,
): Promise<void>;

/** Loads the list again for the current library (after a save or a delete). */
export function refreshFileAutomations(): Promise<void>;
```

`loadFileAutomations`:

1. Set `libraryId = id` and `list = null`.
2. If `id === null`, return.
3. Add 1 to `request`. Call `fetchAutomations({ libraryId: id, acceptsFiles: true }, fetchFn)`.
4. If `request` has changed since step 3, drop the reply. If not, set `list`. On an error, set `list = []`.

### 2. Load the cache when the library changes

In `contextmenu.svelte.ts`, `setActiveLibraryId(libraryId)`: when the value changes, call `void loadFileAutomations(libraryId)`. The Browse page and the Tag page already call `setActiveLibraryId`, so you do not need a page change.

### 3. Submenu data (`contextmenu.svelte.ts`)

```ts
export interface ContextMenuItem {
  label: string;
  disabled?: boolean;
  onSelect: () => void;
  /** When set, the item opens a submenu with these entries; onSelect is not called. */
  children?: ContextMenuEntry[];
}
```

Add this function:

```ts
/** The Automations entry, or null when it must not show. */
export function automationsEntry(): ContextMenuItem | null {
  const path = currentPath();
  if (path !== '/' && path !== '/tag') return null;
  const automations = fileAutomations();
  if (automations !== null && automations.length === 0) return null;
  const fileIds = [...selectionIds()]; // a copy, taken when the menu opens
  const noop = () => {};
  return {
    label: 'Automations',
    disabled: fileIds.length === 0,
    onSelect: noop,
    children:
      automations === null
        ? [{ label: 'Loading…', disabled: true, onSelect: noop }]
        : automations.map((a) => ({ label: a.name, onSelect: () => void runOnFiles(a, fileIds) })),
  };
}

async function runOnFiles(a: AutomationSummary, fileIds: number[]) {
  try {
    await runAutomation(a.id, { fileIds });
    showToast(
      `Queued ${a.name} on ${fileIds.length} file${fileIds.length === 1 ? '' : 's'}`,
      'success',
    );
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  }
}
```

In `entriesFor`, add the Automations entry for every target kind (`file`, `tag`, and `generic`):

- `const automations = automationsEntry();`
- For a `file` target, put it after "View File".
- For a `tag` target, put it after "View Tag".
- For a `generic` target, it is the only specific entry. The current code then adds the separator and the clipboard rows.

Imports: `currentPath` from `../router.svelte`, `selectionIds` from `../selection.svelte`, `runAutomation` from `../api`, `showToast` from `../toast.svelte`, and the cache functions from `../automations.svelte`.

### 4. Submenu rendering (`ContextMenu.svelte`)

- Add the state `let openSub = $state<number | null>(null);`. Set it back to `null` each time `menu` changes.
- When `entry.children` is set, render the item as:
  ```svelte
  <div class="sub-wrap" role="none" onmouseenter={() => !entry.disabled && (openSub = i)}>
    <button
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={openSub === i}
      disabled={entry.disabled ?? false}
      onclick={() => (openSub = openSub === i ? null : i)}
      onkeydown={(e) => e.key === 'ArrowRight' && (openSub = i)}
    >
      {entry.label}<span class="chevron" aria-hidden="true">▸</span>
    </button>
    {#if openSub === i}
      <div class="context-menu submenu" role="menu" aria-label={entry.label} bind:this={subEl}>
        {#each entry.children as child, j (j)}
          ...same rendering as top level (no deeper nesting)...
        {/each}
      </div>
    {/if}
  </div>
  ```
- An item that has no children gets `onmouseenter={() => (openSub = null)}`.
- Position: `.sub-wrap { position: relative; }` and `.submenu { position: absolute; left: 100%; top: -4px; }`. After render, in an `$effect`: if `subEl.getBoundingClientRect().right > window.innerWidth - 4`, add the class `flip` (`left: auto; right: 100%;`).
- In the submenu, `ArrowLeft` and `Escape` set `openSub = null`. `Escape` already closes the whole menu.
- `activate(child)` closes the menu and calls `child.onSelect()`. This is the same as for a top-level item. `onWindowClick` needs no change, because the submenu is inside `menuEl`.
- `.chevron { float: right; margin-left: 12px; color: $color-text-dim; }`.

### 5. Refresh after an edit

In `AutomationPage.svelte`, call `void refreshFileAutomations()` after a successful Save and after a successful Delete.

## Tests

`automations.svelte.test.ts`:

- `loadFileAutomations(3, fetchFn)` requests `/api/automations?libraryId=3&acceptsFiles=1` and stores the list.
- A slower first call that resolves after a second call does not overwrite the second result.
- An error gives `[]`.

`contextmenu.svelte.test.ts`:

- On `/tag`, with 2 selected files and a loaded list of one automation, `entriesFor({ kind: 'file', ... })` holds an enabled "Automations" item with one child.
- With an empty selection, the item is disabled.
- On `/jobs`, there is no Automations item.
- With an empty list (`[]`), there is no Automations item. With a list that is still loading, the only child is "Loading…".
- `onSelect` of the child calls `POST /api/automations/<id>/run` with `{ fileIds: [..] }`, and the selection is the one from when the menu opened. After that, a success toast is in `toasts()`. On a 403 reply, an error toast is there.

`ContextMenu.test.ts`:

- A right-click on `[data-context="file"]` on `/tag` shows "Automations". A hover or a click opens a `role="menu"` named "Automations", and a click on the child closes the whole menu.

Call `cleanup()` in `afterEach`. Reset the selection (`clearSelection`), the toasts, and the cache between tests.

## Done when

- `npm run ci` passes.
- Manual check with `npm run acceptance`: on the Tag page, select files, right-click, open Automations, pick an item. A toast shows, and the job is on the Jobs page.
