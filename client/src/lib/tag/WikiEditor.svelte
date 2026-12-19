<script lang="ts">
  import { Editor } from '@tiptap/core';
  import { onDestroy, onMount } from 'svelte';
  import { createTag, listTags, type TagSummary } from '../api';
  import { notifyRelationshipChanged } from '../contextmenu/contextmenu.svelte';
  import Icon from '../Icon.svelte';
  import { handleSuggestionKey } from '../suggest/keys';
  import SuggestionList from '../suggest/SuggestionList.svelte';
  import TagSuggestionRow from '../suggest/TagSuggestionRow.svelte';
  import { upsertTag } from '../tagStore.svelte';
  import { showToast } from '../toast.svelte';
  import { findActiveWikiLink, type WikiTagLookup } from './wiki';
  import { refreshTagLinks, tagLinkRaw, wikiExtensions } from './wikiEditor';

  type Row = { kind: 'tag'; tag: TagSummary } | { kind: 'create'; text: string };

  let {
    value,
    editable = false,
    lookup,
    libraryId,
    debounceMs = 150,
    placeholder = '',
    ariaLabel = 'Wiki',
    onOpenTag,
    onSave,
  }: {
    /** The markdown on show. A change replaces the content while the editor is read-only. */
    value: string;
    editable?: boolean;
    lookup: WikiTagLookup;
    libraryId: number | null;
    debounceMs?: number;
    placeholder?: string;
    ariaLabel?: string;
    /** The user clicked a tag link while the editor is read-only. */
    onOpenTag: (tagId: number) => void;
    /** Ctrl+S or Cmd+S in edit mode. */
    onSave?: () => void;
  } = $props();

  const SUGGESTION_WIDTH = 320;
  const uid = $props.id();
  const listId = `wiki-suggestions-${uid}`;

  let wrap = $state<HTMLDivElement | null>(null);
  let mount = $state<HTMLDivElement | null>(null);
  let editor = $state.raw<Editor | null>(null);
  /** Goes up on each editor transaction, so the toolbar state reads the editor again. */
  let version = $state(0);

  // ---- `[[` suggestions -------------------------------------------------------

  /** The open `[[query` before the caret, in document positions. */
  let link = $state<{ from: number; to: number; query: string } | null>(null);
  const query = $derived(link?.query ?? null);
  let rows = $state<Row[]>([]);
  let active = $state(0);
  let dismissed = $state<string | null>(null);
  let creating = $state(false);
  let anchor = $state<{ top: number; left: number } | null>(null);
  const open = $derived(query !== null && query !== dismissed && rows.length > 0);

  /** Find an open `[[` link before the caret in the current text block. */
  function readLink() {
    const ed = editor;
    if (!ed || !ed.isEditable || !ed.state.selection.empty) {
      link = null;
      return;
    }
    const caret = ed.state.selection.$from;
    const block = caret.parent;
    if (!block.isTextblock || block.type.spec.code) {
      link = null;
      return;
    }
    // One character for each inline leaf (a tag link, a line break), so that string
    // offsets are document offsets in the block.
    const text = block.textBetween(0, block.content.size, undefined, '\ufffc');
    const found = findActiveWikiLink(text, caret.parentOffset);
    if (!found) {
      link = null;
      return;
    }
    const start = caret.start();
    // A changed query opens a dismissed list again.
    if (dismissed !== null && found.query !== dismissed) dismissed = null;
    link = { from: start + found.start, to: start + found.end, query: found.query };
    placeList(start + found.start);
  }

  function placeList(pos: number) {
    const ed = editor;
    if (!ed || !wrap) return;
    try {
      const caret = ed.view.coordsAtPos(pos);
      const box = wrap.getBoundingClientRect();
      const maxLeft = Math.max(box.width - SUGGESTION_WIDTH, 0);
      anchor = {
        top: Math.max(caret.bottom - box.top + 4, 0),
        left: Math.min(Math.max(caret.left - box.left, 0), maxLeft),
      };
    } catch {
      // jsdom has no layout. The list then shows under the editor.
      anchor = null;
    }
  }

  let request = 0;

  $effect(() => {
    const lib = libraryId;
    const q = query;
    if (lib === null || q === null || q === dismissed) {
      rows = [];
      return;
    }
    const timer = setTimeout(() => {
      const trimmed = q.trim();
      const id = ++request;
      listTags(lib, trimmed, { limit: 10 })
        .then((res) => {
          if (id !== request) return;
          const lower = trimmed.toLowerCase();
          const exact = res.tags.some(
            (tag) => tag.name.toLowerCase() === lower || tag.matchedAlias?.toLowerCase() === lower,
          );
          rows = [
            ...res.tags.map((tag): Row => ({ kind: 'tag', tag })),
            ...(trimmed && !exact ? [{ kind: 'create', text: trimmed } as Row] : []),
          ];
          active = 0;
        })
        .catch(() => {
          // Suggestions are best-effort.
        });
    }, debounceMs);
    return () => clearTimeout(timer);
  });

  function insertLink(range: { from: number; to: number }, tagId: number, label: string) {
    editor
      ?.chain()
      .focus()
      .insertContentAt(range, [
        { type: 'tagLink', attrs: { raw: tagLinkRaw(tagId, label) } },
        { type: 'text', text: ' ' },
      ])
      .run();
  }

  async function pick(row: Row) {
    const range = link;
    if (!range || creating) return;
    rows = [];
    if (row.kind === 'tag') {
      // Link with the alias that the user typed, which can be a secondary alias.
      insertLink(range, row.tag.tagId, row.tag.matchedAlias ?? row.tag.name);
      return;
    }
    if (libraryId === null) return;
    creating = true;
    try {
      const detail = await createTag(libraryId, { alias: row.text });
      const name = detail.aliases.find((alias) => alias.is_primary === 1)?.text ?? row.text;
      upsertTag(
        {
          tagId: detail.tag.tag_id,
          name,
          color: detail.tag.color,
          isCategory: false,
          fileCount: 0,
          parentName: null,
        },
        libraryId,
      );
      insertLink(link ?? range, detail.tag.tag_id, name);
      notifyRelationshipChanged();
    } catch (e) {
      showToast(
        `Could not create tag “${row.text}”: ${e instanceof Error ? e.message : e}`,
        'error',
      );
    } finally {
      creating = false;
    }
  }

  function onKeydown(event: KeyboardEvent): boolean {
    if (
      handleSuggestionKey(event, {
        count: open ? rows.length : 0,
        active,
        setActive: (i) => (active = i),
        pick: (i) => void pick(rows[i]!),
        dismiss: () => (dismissed = query),
        stopPropagation: true,
      })
    ) {
      return true;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && onSave) {
      event.preventDefault();
      onSave();
      return true;
    }
    return false;
  }

  // ---- Editor ------------------------------------------------------------------

  onMount(() => {
    editor = new Editor({
      element: mount!,
      extensions: wikiExtensions({
        placeholder,
        getLookup: () => lookup,
        onOpen: (tagId) => onOpenTag(tagId),
      }),
      content: value,
      contentType: 'markdown',
      editable,
      editorProps: {
        attributes: {
          class: 'wiki-prose',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': ariaLabel,
        },
        handleKeyDown: (_view, event) => onKeydown(event),
      },
      onTransaction: () => {
        version++;
        readLink();
      },
    });
  });

  onDestroy(() => {
    editor?.destroy();
    editor = null;
  });

  $effect(() => {
    const next = editable;
    const ed = editor;
    if (!ed || ed.isEditable === next) return;
    ed.setEditable(next);
    if (next) ed.commands.focus('end');
    else link = null;
  });

  $effect(() => {
    const md = value;
    const ed = editor;
    // In read-only mode the editor shows `value`. This also drops unsaved edits on Cancel.
    if (!ed || editable) return;
    if (ed.getMarkdown() !== md) ed.commands.setContent(md, { contentType: 'markdown' });
  });

  $effect(() => {
    void lookup;
    refreshTagLinks(editor?.storage.tagLink);
  });

  /** The markdown in the editor now. */
  export function getMarkdown(): string {
    return editor?.getMarkdown() ?? value;
  }

  /** Show `value` again and drop the edits. */
  export function reset(): void {
    editor?.commands.setContent(value, { contentType: 'markdown' });
  }

  // ---- Toolbar -------------------------------------------------------------------

  type Tool = {
    label: string;
    text: string;
    isOn?: () => boolean;
    run: (ed: Editor) => void;
  };

  function setLinkFromPrompt(ed: Editor) {
    const current = String(ed.getAttributes('link').href ?? '');
    const href = window.prompt('Link address (leave empty to remove the link)', current);
    if (href === null) return;
    if (href.trim() === '') ed.chain().focus().extendMarkRange('link').unsetLink().run();
    else ed.chain().focus().extendMarkRange('link').setLink({ href: href.trim() }).run();
  }

  const on = (name: string, attrs?: Record<string, unknown>) => () =>
    editor?.isActive(name, attrs) ?? false;

  const toolGroups: Tool[][] = [
    [
      {
        label: 'Bold',
        text: 'B',
        isOn: on('bold'),
        run: (ed) => ed.chain().focus().toggleBold().run(),
      },
      {
        label: 'Italic',
        text: 'I',
        isOn: on('italic'),
        run: (ed) => ed.chain().focus().toggleItalic().run(),
      },
      {
        label: 'Strikethrough',
        text: 'S',
        isOn: on('strike'),
        run: (ed) => ed.chain().focus().toggleStrike().run(),
      },
      {
        label: 'Inline code',
        text: '`',
        isOn: on('code'),
        run: (ed) => ed.chain().focus().toggleCode().run(),
      },
    ],
    [1, 2, 3].map((level) => ({
      label: `Heading ${level}`,
      text: `H${level}`,
      isOn: on('heading', { level }),
      run: (ed: Editor) =>
        ed
          .chain()
          .focus()
          .toggleHeading({ level: level as 1 | 2 | 3 })
          .run(),
    })),
    [
      {
        label: 'Bulleted list',
        text: '•',
        isOn: on('bulletList'),
        run: (ed) => ed.chain().focus().toggleBulletList().run(),
      },
      {
        label: 'Numbered list',
        text: '1.',
        isOn: on('orderedList'),
        run: (ed) => ed.chain().focus().toggleOrderedList().run(),
      },
      {
        label: 'Quote',
        text: '❝',
        isOn: on('blockquote'),
        run: (ed) => ed.chain().focus().toggleBlockquote().run(),
      },
      {
        label: 'Code block',
        text: '{}',
        isOn: on('codeBlock'),
        run: (ed) => ed.chain().focus().toggleCodeBlock().run(),
      },
      {
        label: 'Divider',
        text: '—',
        run: (ed) => ed.chain().focus().setHorizontalRule().run(),
      },
    ],
    [
      { label: 'Link', text: '🔗', isOn: on('link'), run: setLinkFromPrompt },
      {
        label: 'Tag link',
        text: '[[ ]]',
        // Type the opening brackets; the suggestion list opens.
        run: (ed) => ed.chain().focus().insertContent('[[').run(),
      },
    ],
    [
      { label: 'Undo', text: '↶', run: (ed) => ed.chain().focus().undo().run() },
      { label: 'Redo', text: '↷', run: (ed) => ed.chain().focus().redo().run() },
    ],
  ];
</script>

<div class="wiki-editor" class:editable bind:this={wrap}>
  {#if editable}
    <div class="toolbar" role="toolbar" aria-label="Formatting">
      {#each toolGroups as group, g (g)}
        <div class="group">
          {#each group as tool (tool.label)}
            {@const pressed = (void version, tool.isOn?.() ?? false)}
            <button
              type="button"
              class="tool"
              class:on={pressed}
              aria-label={tool.label}
              aria-pressed={tool.isOn ? pressed : undefined}
              title={tool.label}
              onmousedown={(event) => event.preventDefault()}
              onclick={() => editor && tool.run(editor)}
            >
              {tool.text}
            </button>
          {/each}
        </div>
      {/each}
    </div>
  {/if}

  <div class="surface" bind:this={mount}></div>

  {#if open}
    <SuggestionList
      id={listId}
      items={rows}
      key={(row) => (row.kind === 'tag' ? row.tag.tagId : 'create')}
      {active}
      ariaLabel="Wiki tag suggestions"
      maxHeight={240}
      width={SUGGESTION_WIDTH}
      {anchor}
      onActivate={(i) => (active = i)}
      onPick={(row) => void pick(row)}
    >
      {#snippet row(row)}
        {#if row.kind === 'tag'}
          <TagSuggestionRow
            name={row.tag.name}
            color={row.tag.color}
            alias={row.tag.matchedAlias}
            parentName={row.tag.parentName}
            fileCount={row.tag.fileCount}
          />
        {:else}
          <Icon name="plus" size={12} />
          <span>Create <span class="create-text">“{row.text}”</span></span>
          {#if creating}<span class="meta">Creating…</span>{/if}
        {/if}
      {/snippet}
    </SuggestionList>
  {/if}
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  .wiki-editor {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .toolbar {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 0 8px;
    background: $color-sidebar-bg;
  }

  .group {
    display: flex;
    gap: 2px;
    padding-right: 6px;
    border-right: 1px solid $color-border;

    &:last-child {
      border-right: 0;
    }
  }

  .tool {
    min-width: 28px;
    height: 26px;
    padding: 0 6px;
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    color: $color-text-inactive;
    background: transparent;
    border: 0;
    border-radius: 2px;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
      background: $color-chip-bg;
    }

    &.on {
      color: $color-text-strong;
      background: $color-border;
    }
  }

  .surface {
    flex: 1;
    min-height: 0;
  }

  .editable .surface {
    padding: 10px 12px;
    background: $color-shell-bg;
    border-radius: 2px;
  }

  .create-text {
    color: $color-text-strong;
  }

  .meta {
    margin-left: auto;
    font-size: 11px;
    color: $color-text-dim;
  }

  /* ProseMirror makes this DOM, so the rules are global under the editor. */
  .surface :global(.wiki-prose) {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 100%;
    font-size: 14px;
    line-height: 1.6;
    color: $color-text-strong;
    white-space: pre-wrap;
    outline: none;
  }

  .editable .surface :global(.wiki-prose) {
    min-height: 240px;
  }

  .surface :global(.wiki-prose) {
    :global(h1),
    :global(h2),
    :global(h3),
    :global(h4),
    :global(h5),
    :global(h6) {
      margin: 4px 0 0;
      color: $color-text-strong;
    }

    :global(h1) {
      font-size: 20px;
    }

    :global(h2) {
      font-size: 17px;
    }

    :global(h3) {
      font-size: 15px;
    }

    :global(p),
    :global(ul),
    :global(ol),
    :global(blockquote),
    :global(pre) {
      margin: 0;
    }

    :global(ul),
    :global(ol) {
      padding-left: 22px;
    }

    :global(li > p) {
      margin: 0;
    }

    :global(blockquote) {
      padding-left: 10px;
      color: $color-text-dim;
      border-left: 3px solid $color-border;
    }

    :global(code) {
      padding: 1px 5px;
      font-family: $font-mono;
      font-size: 12px;
      background: $color-panel-bg;
      border-radius: 2px;
    }

    :global(pre) {
      padding: 10px;
      overflow-x: auto;
      background: $color-panel-bg;
      border-radius: 2px;

      :global(code) {
        padding: 0;
        background: none;
      }
    }

    :global(a) {
      color: $color-jobs-accent;
      text-decoration: underline;
    }

    :global(hr) {
      width: 100%;
      border: 0;
      border-top: 1px solid $color-border;
    }

    :global(hr.ProseMirror-selectednode) {
      border-top-color: $color-text-strong;
    }

    :global(.wiki-tag-link) {
      display: inline-flex;
      align-items: center;
      min-height: 20px;
      padding: 0 4px;
      font-size: 12px;
      font-weight: 500;
      line-height: 1;
      white-space: nowrap;
      vertical-align: middle;
      border: 1px solid transparent;
      border-radius: 2px;
    }

    :global(.wiki-unresolved) {
      padding: 0 4px;
      font-family: $font-mono;
      font-size: 12px;
      color: $color-text-dim;
      background: $color-panel-bg;
      border-radius: 2px;
    }

    :global(.ProseMirror-selectednode) {
      outline: 2px solid $color-text-strong;
      outline-offset: 1px;
    }

    :global(p.is-editor-empty:first-child::before) {
      float: left;
      height: 0;
      color: $color-text-dim;
      pointer-events: none;
      content: attr(data-placeholder);
    }
  }

  .wiki-editor:not(.editable) :global(.wiki-tag-link) {
    cursor: pointer;
  }
</style>
