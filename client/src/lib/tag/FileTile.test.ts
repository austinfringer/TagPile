import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileSummary } from '../api';
import { clearPreviews } from '../previews.svelte';
import FileTile from './FileTile.svelte';

const file = (memberCount: number): FileSummary => ({
  fileId: 7,
  name: 'a.jpg',
  path: 'a.jpg',
  type: 'image',
  extension: 'jpg',
  size: 1,
  missing: false,
  locationCount: 1,
  memberCount,
});

describe('FileTile badges', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify({ previews: [], notFound: [] })),
    );
  });
  afterEach(() => {
    cleanup();
    clearPreviews();
    vi.unstubAllGlobals();
  });

  it('shows no badge and the own id without a group', () => {
    render(FileTile, { file: file(0) });
    const tile = screen.getByRole('button');
    expect(tile.querySelector('.badge')).toBeNull();
    expect(tile.getAttribute('data-file-id')).toBe('7');
    expect(tile.hasAttribute('data-location-file-id')).toBe(false);
  });

  it('shows ×N on a group tile', () => {
    render(FileTile, { file: file(2) });
    const badge = screen.getByText('×3');
    expect(badge.getAttribute('title')).toBe('3 copies of this image');
    expect(screen.getByRole('button').getAttribute('data-file-id')).toBe('7');
  });

  it('shows ≈ and the primary id on a member tile', () => {
    render(FileTile, { file: file(0), primaryFileId: 3 });
    const tile = screen.getByRole('button');
    expect(screen.getByText('≈')).toBeTruthy();
    expect(tile.getAttribute('data-file-id')).toBe('3');
    expect(tile.getAttribute('data-location-file-id')).toBe('7');
  });
});
