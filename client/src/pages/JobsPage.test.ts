import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationSummary, JobSummary, LibrarySummary } from '../lib/api';
import { currentPath, navigate, queryParam } from '../lib/router.svelte';
import JobsPage from './JobsPage.svelte';

const PHOTOS: LibrarySummary = {
  library_id: 3,
  name: 'Photos',
  root_path: '/data/photos',
  role: 'owner',
  permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
};

function job(overrides: Partial<JobSummary>): JobSummary {
  return {
    id: 'j1',
    type: 'library-scan',
    status: 'running',
    userId: null,
    automationId: null,
    automationName: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: null,
    error: null,
    options: { libraryId: 3, subpath: '2023/2023-11/Iceland' },
    statusData: { state: 'running', message: 'running...', filesScanned: 1284 },
    canManage: true,
    ...overrides,
  };
}

function automation(overrides: Partial<AutomationSummary>): AutomationSummary {
  return {
    id: 'a1',
    libraryId: 3,
    name: 'Nightly scan',
    jobType: 'library-scan',
    options: {},
    selection: { directories: ['.'], ignorePaths: [] },
    visibility: 'admins',
    createdBy: 'u1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    acceptsFiles: false,
    acceptsDirectories: true,
    acceptsQuery: false,
    canEdit: true,
    ...overrides,
  };
}

/** Stubs global fetch for the jobs, libraries, user, and automations endpoints; requests recorded. */
function stubFetch(
  jobs: JobSummary[],
  { isAdmin = false, automations = [] as AutomationSummary[] } = {},
) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith('/api/automations/') && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'new-job' }), { status: 201 });
    }
    if (url.startsWith('/api/automations/') && init?.method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    if (url === '/api/automations/a1')
      return new Response(JSON.stringify({ automation: automations[0] }), { status: 200 });
    if (url === '/api/auth/me')
      return new Response(JSON.stringify({ user: { id: 'u1', username: 'admin', isAdmin } }), {
        status: 200,
      });
    if (url === '/api/automations')
      return new Response(JSON.stringify({ automations }), { status: 200 });
    if (url === '/api/jobs') return new Response(JSON.stringify({ jobs }), { status: 200 });
    if (url === '/api/libraries')
      return new Response(JSON.stringify({ libraries: [PHOTOS] }), { status: 200 });
    return new Response(JSON.stringify({}), { status: 404 });
  });
  return calls;
}

describe('JobsPage', () => {
  beforeEach(() => navigate('/jobs'));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders the header, summary pills, and a job card per job', async () => {
    stubFetch([job({ id: 'a' }), job({ id: 'b', status: 'complete', statusData: null })]);
    render(JobsPage, { pollMs: 60_000 });

    expect(screen.getByRole('heading', { name: 'Jobs' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Queued jobs/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await waitFor(() => expect(screen.getByText('1 running')).toBeInTheDocument());
    expect(screen.getByText('1 completed')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Library scan' })).toHaveLength(2);
    expect(screen.getAllByText('Library: Photos / Folders: 2023/2023-11/Iceland')).toHaveLength(2);
    expect(screen.getByText('1,284')).toBeInTheDocument();
  });

  it('shows an empty-state hint when there are no jobs', async () => {
    stubFetch([]);
    render(JobsPage, { pollMs: 60_000 });

    await waitFor(() => expect(screen.getByText(/No jobs yet/)).toBeInTheDocument());
  });

  it('only offers Halt for active jobs', async () => {
    stubFetch([job({ id: 'a' }), job({ id: 'b', status: 'complete', statusData: null })]);
    render(JobsPage, { pollMs: 60_000 });

    await waitFor(() => expect(screen.getByText('1 running')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Halt' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(2);
  });

  it('hides Halt and Delete for a job the user cannot manage', async () => {
    stubFetch([job({ id: 'a', canManage: false })]);
    render(JobsPage, { pollMs: 60_000 });

    await waitFor(() => expect(screen.getByText('1 running')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Halt' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('halting a job PUTs to its endpoint', async () => {
    const calls = stubFetch([job({ id: 'a' })]);
    render(JobsPage, { pollMs: 60_000 });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Halt' })).toBeInTheDocument());
    await fireEvent.click(screen.getByRole('button', { name: 'Halt' }));

    await waitFor(() =>
      expect(calls).toContainEqual({ url: '/api/jobs/a', init: { method: 'PUT' } }),
    );
  });

  it('clicking a card navigates to its detail page', async () => {
    stubFetch([job({ id: 'abc' })]);
    render(JobsPage, { pollMs: 60_000 });

    await waitFor(() => expect(screen.getByText('1,284')).toBeInTheDocument());
    await fireEvent.click(screen.getByRole('link', { name: 'Library scan' }));

    expect(currentPath()).toBe('/jobs/abc');
  });

  it('switches tabs and keeps the tab in the query string', async () => {
    stubFetch([job({})], { automations: [automation({})] });
    render(JobsPage, { pollMs: 60_000 });

    await waitFor(() => expect(screen.getByText('1,284')).toBeInTheDocument());
    expect(screen.queryByText('Nightly scan')).not.toBeInTheDocument();

    await fireEvent.click(screen.getByRole('tab', { name: /Automations/ }));

    expect(queryParam('tab')).toBe('automations');
    expect(await screen.findByText('Nightly scan')).toBeInTheDocument();
    expect(screen.queryByText('1,284')).not.toBeInTheDocument();
  });

  it('opens the New automation dialog for an admin on the Automations tab', async () => {
    stubFetch([], { isAdmin: true });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    await fireEvent.click(await screen.findByRole('button', { name: 'New automation' }));

    expect(screen.getByRole('dialog', { name: 'New automation' })).toBeInTheDocument();
    expect(currentPath()).toBe('/jobs');
  });

  it('hides New automation, Edit, and Delete from a user who is not an admin', async () => {
    stubFetch([], { isAdmin: false, automations: [automation({ canEdit: false })] });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    await screen.findByText('Nightly scan');
    expect(screen.queryByRole('button', { name: 'New automation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('tells a user who is not an admin when no automations are shared', async () => {
    stubFetch([], { isAdmin: false });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    await screen.findByText('No automations are shared with you.');
  });

  it('lists automations and runs one', async () => {
    const calls = stubFetch([], { automations: [automation({})] });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    expect(await screen.findByText('Nightly scan')).toBeInTheDocument();
    expect(screen.getByText(/Library scan · Photos · Admins/)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Run' }));

    await waitFor(() =>
      expect(
        calls.some((c) => c.url === '/api/automations/a1/run' && c.init?.method === 'POST'),
      ).toBe(true),
    );
  });

  it('opens the dialog with the automation on Edit', async () => {
    stubFetch([], { isAdmin: true, automations: [automation({})] });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    await fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    expect(await screen.findByRole('dialog', { name: 'Edit Nightly scan' })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Nightly scan'),
    );
  });

  it('deletes an automation after confirmation', async () => {
    const calls = stubFetch([], { isAdmin: true, automations: [automation({})] });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const digits = screen.getByText(/^\d{5}$/).textContent ?? '';
    await fireEvent.input(screen.getByRole('textbox', { name: 'Confirmation digits' }), {
      target: { value: digits },
    });
    const modal = screen.getByRole('dialog');
    await fireEvent.click(modal.querySelector('button') as HTMLButtonElement);

    await waitFor(() =>
      expect(
        calls.some((c) => c.url === '/api/automations/a1' && c.init?.method === 'DELETE'),
      ).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('disables Run for an automation with no default selection', async () => {
    stubFetch([], { automations: [automation({ selection: null })] });
    navigate('/jobs?tab=automations');
    render(JobsPage, { pollMs: 60_000 });

    expect(await screen.findByRole('button', { name: 'Run' })).toBeDisabled();
  });

  it('shows the automation name on a job card', async () => {
    stubFetch([job({ automationId: 'a1', automationName: 'Nightly scan' })]);
    render(JobsPage, { pollMs: 60_000 });

    expect(await screen.findByText('Automation: Nightly scan')).toBeInTheDocument();
  });
});
