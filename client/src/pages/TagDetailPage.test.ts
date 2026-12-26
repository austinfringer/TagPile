import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Alias, Exemplar, TagDetail, TagInstance, TagSummary } from '../lib/api';
import {
  notifyRelationshipChanged,
  setActiveLibraryId,
} from '../lib/contextmenu/contextmenu.svelte';
import { navigate } from '../lib/router.svelte';
import type { Editor } from '@tiptap/core';
import TagDetailPage from './TagDetailPage.svelte';

const wikiEditor = () =>
  (screen.getByRole('textbox', { name: 'Wiki writeup' }) as HTMLElement & { editor: Editor })
    .editor;

const TAGS: TagSummary[] = [
  { tagId: 4, name: 'Visual', color: '#6366f1', isCategory: true, fileCount: 5, parentName: null },
  { tagId: 5, name: 'Art', color: '#1416b2', isCategory: true, fileCount: 3, parentName: 'Visual' },
  {
    tagId: 6,
    name: 'Landscape',
    color: '#10b981',
    isCategory: false,
    fileCount: 2,
    parentName: 'Art',
  },
  { tagId: 7, name: 'Moody', color: '#ec4899', isCategory: false, fileCount: 1, parentName: null },
  {
    tagId: 8,
    name: 'Golden Hour',
    color: '#f59e0b',
    isCategory: false,
    fileCount: 4,
    parentName: 'Landscape',
  },
  {
    tagId: 9,
    name: 'Sunset',
    color: '#ef4444',
    isCategory: false,
    fileCount: 1,
    parentName: 'Golden Hour',
  },
];

function createStubState(exemplars: Exemplar[] = []) {
  let nextAliasId = 20;
  let nextValueId = 300;
  let color: string | null = '#10b981';
  let isCategory = 0;
  let wikiText = '# Landscape Notes\n\nIncludes **scenic** views like [[8|Golden Hour]].';

  let aliases: Alias[] = [
    {
      alias_id: 10,
      tag_id: 6,
      library_id: 3,
      text: 'Landscape',
      is_primary: 1,
      is_shorthand: 0,
    },
    {
      alias_id: 11,
      tag_id: 6,
      library_id: 3,
      text: 'land',
      is_primary: 0,
      is_shorthand: 1,
    },
  ];

  const instances: TagInstance[] = [
    {
      tagId: 5,
      name: 'Art',
      values: [
        { valueId: 201, kind: 'parent', primary: true },
        { valueId: 202, kind: 'text', text: 'Outdoor scenes' },
      ],
    },
    {
      tagId: 7,
      name: 'Moody',
      values: [{ valueId: 204, kind: 'component', recursive: false, attributed: true }],
    },
  ];

  const currentDetail = (): TagDetail => ({
    tag: {
      tag_id: 6,
      library_id: 3,
      is_category: isCategory,
      file_count: 2,
      color,
      wiki_text: wikiText,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    aliases: [...aliases].sort((a, b) => b.is_primary - a.is_primary || a.alias_id - b.alias_id),
    instances: instances.map((i) => ({ ...i, values: [...i.values] })),
    parents: [{ tagId: 5, name: 'Art', color: '#1416b2' }],
    ancestors: [
      { tagId: 5, name: 'Art', color: '#1416b2' },
      { tagId: 4, name: 'Visual', color: '#6366f1' },
    ],
    children: [{ tagId: 8, name: 'Golden Hour', color: '#f59e0b' }],
    descendants: [
      { tagId: 8, name: 'Golden Hour', color: '#f59e0b' },
      { tagId: 9, name: 'Sunset', color: '#ef4444' },
    ],
  });

  const calls: { url: string; init?: RequestInit }[] = [];

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

    if (url.startsWith('/api/libraries/3/tags') && !url.includes('/tags/6') && !init) {
      const parsed = new URL(url, 'http://localhost');
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      const filtered = q
        ? TAGS.filter(
            (t) => t.name.toLowerCase().startsWith(q) || (t.tagId === 7 && 'dusk'.startsWith(q)),
          ).map((t) => (!t.name.toLowerCase().startsWith(q) ? { ...t, matchedAlias: 'dusk' } : t))
        : TAGS;
      return json({ total: filtered.length, tags: filtered });
    }
    if (url.startsWith('/api/libraries/3/autocomplete') && !init) {
      const parsed = new URL(url, 'http://localhost');
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      if ('dusk'.startsWith(q)) {
        return json({
          from: 0,
          to: q.length,
          completions: [
            { text: 'dusk', kind: 'tag', tagId: 7, fileCount: 1, primary: 'Moody', parent: null },
          ],
        });
      }
      return json({ from: 0, to: q.length, completions: [] });
    }
    if (url === '/api/libraries/3/tags/6/exemplars' && !init) {
      return json({ exemplars });
    }
    if (url === '/api/libraries/3/tags' && init?.method === 'POST') {
      const { alias } = JSON.parse(String(init.body)) as { alias: string };
      const created: TagDetail = {
        ...currentDetail(),
        tag: { ...currentDetail().tag, tag_id: 40, wiki_text: '', color: null },
        aliases: [
          { alias_id: 90, tag_id: 40, library_id: 3, text: alias, is_primary: 1, is_shorthand: 0 },
        ],
      };
      return json({ tag: created }, 201);
    }
    if (url === '/api/libraries/3/tags/6' && !init) {
      return json({ tag: currentDetail() });
    }
    if (url === '/api/libraries/3/tags/6' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as {
        color?: string | null;
        isCategory?: boolean;
        wikiText?: string;
      };
      if (body.color !== undefined) color = body.color;
      if (body.isCategory !== undefined) isCategory = body.isCategory ? 1 : 0;
      if (body.wikiText !== undefined) wikiText = body.wikiText;
      return json({ tag: currentDetail() });
    }
    if (url === '/api/libraries/3/tags/6/aliases' && init?.method === 'POST') {
      const { text } = JSON.parse(String(init.body)) as { text: string };
      aliases.push({
        alias_id: nextAliasId++,
        tag_id: 6,
        library_id: 3,
        text,
        is_primary: 0,
        is_shorthand: 0,
      });
      return json({ tag: currentDetail() }, 201);
    }
    if (url.startsWith('/api/libraries/3/tags/6/aliases/') && init?.method === 'PATCH') {
      const aliasId = Number(url.split('/').pop());
      const body = JSON.parse(String(init.body)) as {
        text?: string;
        primary?: boolean;
        shorthand?: boolean;
      };
      const target = aliases.find((a) => a.alias_id === aliasId);
      if (!target) return json({ error: 'Alias not found' }, 404);
      if (body.text !== undefined) target.text = body.text;
      if (body.primary === true) {
        for (const a of aliases) a.is_primary = a.alias_id === aliasId ? 1 : 0;
      }
      if (body.shorthand === true) {
        for (const a of aliases) a.is_shorthand = a.alias_id === aliasId ? 1 : 0;
      }
      if (body.shorthand === false) {
        target.is_shorthand = 0;
      }
      return json({ tag: currentDetail() });
    }
    if (url.startsWith('/api/libraries/3/tags/6/aliases/') && init?.method === 'DELETE') {
      const aliasId = Number(url.split('/').pop());
      aliases = aliases.filter((a) => a.alias_id !== aliasId);
      return new Response(null, { status: 204 });
    }
    if (url.match(/\/api\/libraries\/3\/tags\/6\/tags\/\d+\/values$/) && init?.method === 'POST') {
      const parts = url.split('/');
      const refTagId = Number(parts[parts.length - 2]);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const tagInfo = TAGS.find((t) => t.tagId === refTagId);
      let inst = instances.find((i) => i.tagId === refTagId);
      if (!inst) {
        inst = { tagId: refTagId, name: tagInfo?.name ?? `#${refTagId}`, values: [] };
        instances.push(inst);
      }
      const value = { valueId: nextValueId++, ...body } as TagInstance['values'][number];
      inst.values.push(value);
      return json({ value }, 201);
    }
    if (url.startsWith('/api/libraries/3/tags/6/values/') && init?.method === 'PATCH') {
      const valueId = Number(url.split('/').pop());
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const value = { valueId, ...body } as TagInstance['values'][number];
      for (const inst of instances) {
        inst.values = inst.values.map((v) => (v.valueId === valueId ? value : v));
      }
      return json({ value });
    }
    if (url.startsWith('/api/libraries/3/tags/6/values/') && init?.method === 'DELETE') {
      const valueId = Number(url.split('/').pop());
      for (const inst of instances) {
        inst.values = inst.values.filter((v) => v.valueId !== valueId);
      }
      return new Response(null, { status: 204 });
    }
    return json({ error: 'not stubbed' }, 404);
  });

  return calls;
}

describe('TagDetailPage', () => {
  afterEach(() => {
    cleanup();
    setActiveLibraryId(null);
    navigate('/');
    vi.unstubAllGlobals();
  });

  it('renders the wiki, opens [[tag]] links, and shows the hierarchy on its tab', async () => {
    createStubState();
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Landscape Notes' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');

    const wikiSection = screen.getByRole('region', { name: 'Wiki' });
    expect(within(wikiSection).getByText('scenic').tagName).toBe('STRONG');
    const wikiTagLink = await within(wikiSection).findByText('Golden Hour');
    expect(wikiTagLink).toHaveClass('wiki-tag-link');
    expect(wikiTagLink.dataset.tagId).toBe('8');
    expect(screen.getByRole('textbox', { name: 'Wiki writeup' })).toHaveAttribute(
      'contenteditable',
      'false',
    );

    expect(await screen.findByText(/No exemplar files/)).toBeInTheDocument();

    await fireEvent.click(screen.getByRole('tab', { name: /Relationships/ }));
    const hierarchy = screen.getByRole('region', { name: 'Tag hierarchy' });
    const parentsGroup = within(hierarchy).getByRole('region', { name: 'Parents' });
    const ancestorsGroup = within(hierarchy).getByRole('region', { name: 'Ancestors' });
    const childrenGroup = within(hierarchy).getByRole('region', { name: 'Children' });
    const descendantsGroup = within(hierarchy).getByRole('region', { name: 'Descendants' });
    expect(within(parentsGroup).getByText('Art')).toBeInTheDocument();
    expect(within(ancestorsGroup).getByText('Visual')).toBeInTheDocument();
    expect(within(ancestorsGroup).queryByText('Art')).not.toBeInTheDocument();
    expect(within(childrenGroup).getByText('Golden Hour')).toBeInTheDocument();
    expect(within(descendantsGroup).getByText('Sunset')).toBeInTheDocument();
    expect(within(descendantsGroup).queryByText('Golden Hour')).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole('tab', { name: 'Wiki' }));
    await fireEvent.click(await screen.findByText('Golden Hour'));
    expect(window.location.pathname).toBe('/tags/8');
  });

  it('edits the wiki with [[tag]] alias suggestions and saves it as markdown', async () => {
    const calls = createStubState();
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    await fireEvent.click(await screen.findByRole('button', { name: 'Edit Wiki' }));
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    const editor = wikiEditor();
    expect(editor.isEditable).toBe(true);

    editor.commands.setContent('Linked to ', { contentType: 'markdown' });
    editor.commands.focus('end');
    editor.commands.insertContent('[[du');

    const listbox = await screen.findByRole('listbox', { name: 'Wiki tag suggestions' });
    expect(within(listbox).getByText('Moody')).toBeInTheDocument();
    expect(within(listbox).getByText('alias “dusk”')).toBeInTheDocument();

    await fireEvent.keyDown(editor.view.dom, { key: 'Tab' });
    expect(editor.getMarkdown().trimEnd()).toBe('Linked to [[7|dusk]]');
    expect(screen.queryByRole('listbox', { name: 'Wiki tag suggestions' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'Save Wiki' }));
    await waitFor(() => {
      const patch = calls.find(
        (c) => c.url === '/api/libraries/3/tags/6' && c.init?.method === 'PATCH',
      );
      expect(JSON.parse(String(patch?.init?.body)).wikiText.trimEnd()).toBe('Linked to [[7|dusk]]');
    });
    await waitFor(() => expect(wikiEditor().isEditable).toBe(false));
    expect(within(screen.getByRole('region', { name: 'Wiki' })).getByText('dusk')).toHaveClass(
      'wiki-tag-link',
    );
  });

  it('creates a tag from the [[ suggestion list', async () => {
    const calls = createStubState();
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    await fireEvent.click(await screen.findByRole('button', { name: 'Edit Wiki' }));
    const editor = wikiEditor();
    editor.commands.setContent('', { contentType: 'markdown' });
    editor.commands.insertContent('[[Zebra');

    const listbox = await screen.findByRole('listbox', { name: 'Wiki tag suggestions' });
    await fireEvent.mouseDown(within(listbox).getByText(/Create/));

    await waitFor(() => expect(editor.getMarkdown().trimEnd()).toBe('[[40|Zebra]]'));
    expect(calls).toContainEqual({
      url: '/api/libraries/3/tags',
      init: expect.objectContaining({ method: 'POST', body: JSON.stringify({ alias: 'Zebra' }) }),
    });
  });

  it('cancels a wiki edit and shows the saved text again', async () => {
    const calls = createStubState();
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    await fireEvent.click(await screen.findByRole('button', { name: 'Edit Wiki' }));
    wikiEditor().commands.setContent('Thrown away', { contentType: 'markdown' });
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Landscape Notes' })).toBeInTheDocument(),
    );
    expect(screen.queryByText('Thrown away')).toBeNull();
    expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(false);
  });

  it('shows exemplar previews in the footer and opens the Exemplars tab', async () => {
    const file = (fileId: number, name: string) => ({
      fileId,
      name,
      path: `a/${name}`,
      type: 'image',
      extension: 'png',
      size: 10,
      missing: false,
      locationCount: 1,
      variantCount: 1,
      coverLocationId: 1,
    });
    const exemplar = (fileId: number, name: string, polarity: 'positive' | 'negative') => ({
      fileId,
      polarity,
      description: '',
      position: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      file: file(fileId, name),
    });
    createStubState([exemplar(51, 'hill.png', 'positive'), exemplar(52, 'city.png', 'negative')]);
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    const strip = await screen.findByLabelText('Exemplar files');
    expect(await within(strip).findByRole('button', { name: 'hill.png' })).toBeInTheDocument();
    expect(
      within(strip).getByRole('button', { name: 'city.png (non-example)' }),
    ).toBeInTheDocument();

    await fireEvent.click(within(strip).getByRole('button', { name: 'Manage' }));
    expect(screen.getByRole('tab', { name: 'Exemplars' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('region', { name: 'Examples' })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('tab', { name: 'Wiki' }));
  });

  it('manages aliases on their tab, and relationships and values on theirs', async () => {
    const calls = createStubState();
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    await fireEvent.click(await screen.findByRole('tab', { name: /Aliases/ }));
    await waitFor(() => expect(screen.getAllByLabelText('Alias text')).toHaveLength(2));

    const primaryBoxes = screen.getAllByLabelText('Primary alias') as HTMLInputElement[];
    await fireEvent.click(primaryBoxes[1]!);
    await waitFor(() => {
      expect(calls).toContainEqual({
        url: '/api/libraries/3/tags/6/aliases/11',
        init: expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ primary: true, shorthand: false }),
        }),
      });
    });

    await fireEvent.input(screen.getByLabelText('New alias'), { target: { value: 'scenery' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Add Alias' }));
    await waitFor(() => expect(screen.getAllByLabelText('Alias text')).toHaveLength(3));

    await fireEvent.click(screen.getByRole('tab', { name: /Relationships/ }));
    const textValueInput = screen.getByLabelText('Text value');
    expect(textValueInput).toHaveValue('Outdoor scenes');
    await fireEvent.input(textValueInput, { target: { value: 'Panoramic outdoor scenes' } });
    const relRegion = screen.getByRole('region', { name: 'Relationships & Values' });
    await fireEvent.click(within(relRegion).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(calls).toContainEqual({
        url: '/api/libraries/3/tags/6/values/202',
        init: expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ kind: 'text', text: 'Panoramic outdoor scenes' }),
        }),
      });
    });
    await fireEvent.click(screen.getByRole('tab', { name: 'Wiki' }));
  });

  it('keeps unsaved alias and value edits when a relationship change reloads the page', async () => {
    const calls = createStubState();
    render(TagDetailPage, { id: '6', libraryId: 3, debounceMs: 1 });

    await fireEvent.click(await screen.findByRole('tab', { name: /Aliases/ }));
    await waitFor(() => expect(screen.getAllByLabelText('Alias text')).toHaveLength(2));
    await fireEvent.input(screen.getAllByLabelText('Alias text')[1]!, {
      target: { value: 'terrain' },
    });
    await fireEvent.click(screen.getByRole('tab', { name: /Relationships/ }));
    await fireEvent.input(screen.getByLabelText('Text value'), { target: { value: 'Vistas' } });

    const loads = () => calls.filter((c) => c.url === '/api/libraries/3/tags/6').length;
    const before = loads();
    notifyRelationshipChanged();
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByLabelText('Text value')).toHaveValue('Vistas');
    await fireEvent.click(screen.getByRole('tab', { name: /Aliases/ }));
    expect(screen.getAllByLabelText('Alias text')[1]).toHaveValue('terrain');
  });
});
