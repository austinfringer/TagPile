import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '.';
import type { AutomationSummary, LibrarySummary } from '../api';
import AutomationModal from './AutomationModal.svelte';

const PHOTOS: LibrarySummary = {
  library_id: 3,
  name: 'Photos',
  root_path: '/data/photos',
  role: 'owner',
  permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
};

const SAVED: AutomationSummary = {
  id: 'a1',
  libraryId: 3,
  name: 'Nightly scan',
  jobType: 'library-scan',
  options: {},
  selection: { directories: ['.'], ignorePaths: [] },
  visibility: 'members',
  createdBy: 'u1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  acceptsFiles: false,
  acceptsDirectories: true,
  acceptsQuery: false,
  canEdit: true,
};

function stubFetch() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/libraries') return json({ libraries: [PHOTOS] });
    if (url === '/api/automations' && method === 'POST')
      return json({ automation: { ...SAVED, id: 'new1' } }, 201);
    if (url === '/api/automations' && method === 'GET') return json({ automations: [] });
    if (url === '/api/automations/a1' && method === 'PUT')
      return json({ automation: { ...SAVED, ...(calls.at(-1)!.body as object) } });
    if (url === '/api/automations/a1') return json({ automation: SAVED });
    if (url === '/api/jobs' && method === 'POST') return json({ id: 'j1' }, 201);
    return json({ error: 'not found' }, 404);
  });
  return calls;
}

const button = (name: string) => screen.getByRole('button', { name });

describe('AutomationModal', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('creates an automation, reports it, and closes', async () => {
    const calls = stubFetch();
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(AutomationModal, { id: null, onSaved, onClose });

    expect(screen.getByRole('dialog', { name: 'New automation' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeEnabled());
    await fireEvent.input(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: '  Nightly scan ' },
    });
    await fireEvent.change(screen.getByRole('combobox', { name: 'Job type' }), {
      target: { value: 'library-scan' },
    });
    await fireEvent.change(screen.getByRole('combobox', { name: 'Library' }), {
      target: { value: '3' },
    });
    await waitFor(() => expect(button('Save')).toBeEnabled());
    await fireEvent.click(button('Save'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'new1' }));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      libraryId: 3,
      name: 'Nightly scan',
      jobType: 'library-scan',
      options: {},
      selection: { directories: ['.'], ignorePaths: [] },
      visibility: 'private',
    });
  });

  it('prefills a saved automation, locks the library, and saves with PUT', async () => {
    const calls = stubFetch();
    const onClose = vi.fn();
    render(AutomationModal, { id: 'a1', onSaved: () => {}, onClose });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeDisabled());

    expect(screen.getByRole('dialog', { name: 'Edit Nightly scan' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Nightly scan');
    expect(screen.getByRole('combobox', { name: 'Visible to' })).toHaveValue('members');

    await fireEvent.input(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Renamed' },
    });
    await fireEvent.click(button('Save'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ name: 'Renamed' });
  });

  it('warns when some viewers cannot run the job', async () => {
    stubFetch();
    render(AutomationModal, { id: 'a1', onSaved: () => {}, onClose: () => {} });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeDisabled());

    await fireEvent.change(screen.getByRole('combobox', { name: 'Visible to' }), {
      target: { value: 'editors' },
    });

    expect(screen.getByText(/do not have the library permission/)).toBeInTheDocument();
  });

  it('starts a job with Run once and saves nothing', async () => {
    const calls = stubFetch();
    const onClose = vi.fn();
    render(AutomationModal, { id: 'a1', onSaved: () => {}, onClose });
    await waitFor(() => expect(button('Run once')).toBeEnabled());

    await fireEvent.click(button('Run once'));

    await waitFor(() => expect(calls.some((c) => c.url === '/api/jobs')).toBe(true));
    expect(calls.find((c) => c.url === '/api/jobs')?.body).toEqual({
      jobType: 'library-scan',
      options: {
        libraryId: 3,
        selection: { directories: ['.'], ignorePaths: [], fileIds: [] },
      },
    });
    expect(
      calls.some(
        (c) => c.method === 'PUT' || (c.method === 'POST' && c.url === '/api/automations'),
      ),
    ).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes with Cancel', async () => {
    stubFetch();
    const onClose = vi.fn();
    render(AutomationModal, { id: null, onSaved: () => {}, onClose });

    await fireEvent.click(button('Cancel'));

    expect(onClose).toHaveBeenCalled();
  });
});
