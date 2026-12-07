import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../lib/jobs';
import type { AutomationSummary, LibrarySummary } from '../lib/api';
import { currentPath, navigate } from '../lib/router.svelte';
import { toasts } from '../lib/toast.svelte';
import AutomationPage from './AutomationPage.svelte';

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

function stubFetch(isAdmin: boolean, automation: AutomationSummary | null = SAVED) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/auth/me') return json({ user: { id: 'u1', username: 'x', isAdmin } });
    if (url === '/api/libraries') return json({ libraries: [PHOTOS] });
    if (url === '/api/automations' && method === 'POST')
      return json({ automation: { ...SAVED, id: 'new1' } }, 201);
    if (url === '/api/automations/a1/run') return json({ id: 'j9' }, 201);
    if (url === '/api/automations/a1' && method === 'PUT')
      return json({ automation: { ...SAVED, ...(calls.at(-1)!.body as object) } });
    if (url === '/api/automations/a1' && method === 'DELETE')
      return new Response(null, { status: 204 });
    if (url === '/api/automations/a1' && automation) return json({ automation });
    if (url === '/api/jobs' && method === 'POST') return json({ id: 'j1' }, 201);
    return json({ error: 'not found' }, 404);
  });
  return calls;
}

const button = (name: string) => screen.getByRole('button', { name });

async function ready() {
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeEnabled());
}

describe('AutomationPage', () => {
  beforeEach(() => navigate('/automations/new'));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('creates an automation and navigates to it', async () => {
    const calls = stubFetch(true);
    render(AutomationPage, { id: null });
    await ready();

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

    await waitFor(() => expect(currentPath()).toBe('/automations/new1'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      libraryId: 3,
      name: 'Nightly scan',
      jobType: 'library-scan',
      options: {},
      selection: { directories: ['.'], ignorePaths: [] },
      visibility: 'private',
    });
  });

  it('refuses a user who is not an admin on the new page', async () => {
    stubFetch(false);
    render(AutomationPage, { id: null });

    expect(await screen.findByText('Only admins can create automations.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('prefills an existing automation, locks the library, and saves with PUT', async () => {
    const calls = stubFetch(true);
    render(AutomationPage, { id: 'a1' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeDisabled());

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Nightly scan');
    expect(screen.getByRole('combobox', { name: 'Visible to' })).toHaveValue('members');
    await waitFor(() => expect(button('Run')).toBeEnabled());

    await fireEvent.input(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Renamed' },
    });
    await waitFor(() => expect(button('Run')).toBeDisabled());

    await fireEvent.click(button('Save'));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ name: 'Renamed' });
  });

  it('lets a non-admin run a saved automation read-only', async () => {
    const calls = stubFetch(false);
    render(AutomationPage, { id: 'a1' });

    await waitFor(() => expect(button('Run')).toBeEnabled());
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByText('Photos')).toBeInTheDocument();

    await fireEvent.click(button('Run'));
    await waitFor(() =>
      expect(calls.some((c) => c.url === '/api/automations/a1/run' && c.method === 'POST')).toBe(
        true,
      ),
    );
    await waitFor(() =>
      expect(toasts().some((t) => t.message === 'Queued Nightly scan')).toBe(true),
    );
  });

  it('warns when some viewers cannot run the job', async () => {
    stubFetch(true);
    render(AutomationPage, { id: 'a1' });
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeDisabled());

    await fireEvent.change(screen.getByRole('combobox', { name: 'Visible to' }), {
      target: { value: 'editors' },
    });

    expect(screen.getByText(/do not have the library permission/)).toBeInTheDocument();
  });

  it('starts a job with Run once and saves nothing', async () => {
    const calls = stubFetch(true);
    render(AutomationPage, { id: 'a1' });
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
    expect(calls.some((c) => c.method === 'PUT' || c.url === '/api/automations')).toBe(false);
  });

  it('deletes after confirmation and goes to /jobs', async () => {
    const calls = stubFetch(true);
    render(AutomationPage, { id: 'a1' });
    await waitFor(() => expect(button('Delete')).toBeEnabled());

    await fireEvent.click(button('Delete'));
    const digits = screen.getByText(/^\d{5}$/).textContent ?? '';
    await fireEvent.input(screen.getByRole('textbox', { name: 'Confirmation digits' }), {
      target: { value: digits },
    });
    const modal = screen.getByRole('dialog');
    await fireEvent.click(modal.querySelector('button') as HTMLButtonElement);

    await waitFor(() => expect(currentPath()).toBe('/jobs'));
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/automations/a1')).toBe(true);
  });
});
