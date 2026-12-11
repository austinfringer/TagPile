import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibrarySummary } from '../api';
import './index';
import JobDraftForm from './JobDraftForm.svelte';

const libraries: LibrarySummary[] = [
  {
    library_id: 3,
    name: 'Photos',
    root_path: '/data/photos',
    role: 'owner',
    permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
  },
];

function stubLibraries() {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    if (String(input) === '/api/libraries') {
      return new Response(JSON.stringify({ libraries }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  });
}

describe('JobDraftForm', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('emits a complete draft for the chosen type and library', async () => {
    stubLibraries();
    const onChange = vi.fn();
    render(JobDraftForm, { onChange });

    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeEnabled());
    await fireEvent.change(screen.getByRole('combobox', { name: 'Job type' }), {
      target: { value: 'library-scan' },
    });
    await fireEvent.change(screen.getByRole('combobox', { name: 'Library' }), {
      target: { value: '3' },
    });

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        jobType: 'library-scan',
        libraryId: 3,
        options: {},
        selection: { directories: ['.'], ignorePaths: [] },
      }),
    );
  });

  it('disables the library select when the library is locked', async () => {
    stubLibraries();
    render(JobDraftForm, { libraryLocked: true, onChange: vi.fn() });

    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Library' })).toBeDisabled());
  });
});
