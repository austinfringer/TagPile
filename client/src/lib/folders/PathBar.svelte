<script lang="ts">
  import { tick } from 'svelte';
  import { completeFolders } from '../api';
  import Icon from '../Icon.svelte';
  import { applyCompletion, crumbs, normalizeTypedPath, splitForCompletion } from './path';

  let {
    rootLabel,
    path,
    libraryId,
    onNavigate,
    debounceMs = 200,
  }: {
    rootLabel: string;
    /** The current folder, in the API path form. '' is the root. */
    path: string;
    libraryId: number;
    onNavigate: (path: string) => void;
    debounceMs?: number;
  } = $props();

  let editing = $state(false);
  let text = $state('');
  /** Subfolder names for the typed text. */
  let names = $state<string[]>([]);
  /** The highlighted completion, or -1 for none. */
  let active = $state(-1);
  /** True after the user typed: the opened bar shows no list until then. */
  let touched = false;
  let input = $state<HTMLInputElement | null>(null);

  const parts = $derived(crumbs(path, rootLabel));
  const open = $derived(editing && names.length > 0);

  async function startEdit() {
    if (editing) return;
    text = path;
    touched = false;
    names = [];
    active = -1;
    editing = true;
    await tick();
    input?.focus();
    input?.select();
  }

  function cancel() {
    editing = false;
    names = [];
  }

  let request = 0;

  $effect(() => {
    const lib = libraryId;
    const draft = text;
    if (!editing || !touched) return;
    const timer = setTimeout(() => {
      const { parent, prefix } = splitForCompletion(draft);
      const id = ++request;
      completeFolders(lib, parent, prefix, 10)
        .then((result) => {
          if (id !== request || text !== draft) return;
          names = result;
          active = -1;
        })
        .catch(() => {
          // The list is best-effort.
        });
    }, debounceMs);
    return () => clearTimeout(timer);
  });

  function accept(name: string) {
    text = applyCompletion(text, name);
    names = [];
    active = -1;
    void tick().then(() => input?.focus());
  }

  function submit() {
    const next = normalizeTypedPath(text);
    if (next === null) return;
    editing = false;
    names = [];
    onNavigate(next);
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'ArrowDown' && open) {
      event.preventDefault();
      active = (active + 1) % names.length;
    } else if (event.key === 'ArrowUp' && open) {
      event.preventDefault();
      active = (active - 1 + names.length) % names.length;
    } else if (event.key === 'Tab' && open) {
      event.preventDefault();
      accept(names[active < 0 ? 0 : active]!);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (open && active >= 0) accept(names[active]!);
      else submit();
    }
  }

  const invalid = $derived(editing && normalizeTypedPath(text) === null);
</script>

{#if editing}
  <div class="path-bar editing" class:invalid>
    <Icon name="folder" size={14} />
    <input
      bind:this={input}
      type="text"
      aria-label="Folder path"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls="path-suggestions"
      aria-activedescendant={open && active >= 0 ? `path-suggestion-${active}` : undefined}
      spellcheck="false"
      bind:value={text}
      oninput={() => (touched = true)}
      onkeydown={onKeydown}
      onblur={cancel}
    />
    {#if open}
      <ul class="suggestions" role="listbox" id="path-suggestions" aria-label="Folder suggestions">
        {#each names as name, i (name)}
          <li
            role="option"
            id={`path-suggestion-${i}`}
            aria-selected={i === active}
            class:active={i === active}
          >
            <button
              type="button"
              tabindex="-1"
              onmousemove={() => (active = i)}
              onmousedown={(event) => {
                event.preventDefault();
                accept(name);
              }}
            >
              <span class="text">{name}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{:else}
  <!-- The bar itself takes a click on its empty area; the keyboard uses the edit button. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="path-bar" onclick={startEdit}>
    <nav class="crumbs" aria-label="Folder path">
      {#each parts as part, i (part.path)}
        {#if i > 0}<span class="sep">/</span>{/if}
        <button
          type="button"
          class="crumb"
          aria-current={i === parts.length - 1 ? 'page' : undefined}
          onclick={(event) => {
            event.stopPropagation();
            onNavigate(part.path);
          }}
        >
          {part.label}
        </button>
      {/each}
    </nav>
    <button
      type="button"
      class="edit"
      aria-label="Edit path"
      onclick={(event) => {
        event.stopPropagation();
        void startEdit();
      }}
    >
      Edit
    </button>
  </div>
{/if}

<style lang="scss">
  @use '../../styles/variables' as *;

  .path-bar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 0 10px;
    color: $color-text-dim;
    background: $color-chip-bg;
    border-radius: 2px;
    cursor: text;

    &.editing {
      background: $color-border;
    }

    &.invalid {
      outline: 1px solid $color-error;
    }

    input {
      flex: 1;
      min-width: 0;
      padding: 6px 0;
      font-family: inherit;
      font-size: 13px;
      color: $color-text-strong;
      background: transparent;
      border: 0;
      outline: none;
    }
  }

  .crumbs {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    font-size: 12px;
  }

  .crumb,
  .edit {
    padding: 3px 6px;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-strong;
    background: none;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover {
      background: $color-border;
    }
  }

  .crumb[aria-current='page'] {
    font-weight: 600;
  }

  .edit {
    color: $color-text-dim;
  }

  .suggestions {
    position: absolute;
    z-index: 100;
    top: calc(100% + 4px);
    right: 0;
    left: 0;
    max-height: 260px;
    margin: 0;
    padding: 4px;
    overflow-y: auto;
    list-style: none;
    background: $color-panel-bg;
    border: 0;
    border-radius: 2px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 50%);

    li button {
      display: flex;
      align-items: baseline;
      gap: 8px;
      width: 100%;
      padding: 6px 10px;
      font-family: inherit;
      font-size: 12px;
      color: $color-text-strong;
      text-align: left;
      background: none;
      border: 0;
      cursor: pointer;
    }

    li.active button {
      background: $color-chip-bg;
    }

    .text {
      font-weight: 600;
    }
  }
</style>
