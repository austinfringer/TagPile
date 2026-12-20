import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileSummary } from '../api';
import { clearPreviews } from '../previews.svelte';
import FileTile from './FileTile.svelte';

const file = (variantCount: number): FileSummary => ({
  fileId: 7,
  name: 'a.jpg',
  path: 'a.jpg',
  type: 'image',
  extension: 'jpg',
  size: 1,
  missing: false,
  locationCount: 1,
  variantCount,
  coverLocationId: 1,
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

  it('shows no badge for a file with one version', () => {
    render(FileTile, { file: file(1) });
    const tile = screen.getByRole('button');
    expect(tile.querySelector('.badge')).toBeNull();
    expect(tile.getAttribute('data-file-id')).toBe('7');
  });

  it('shows ×N when the file has N versions', () => {
    render(FileTile, { file: file(3) });
    const badge = screen.getByText('×3');
    expect(badge.getAttribute('title')).toBe('3 versions of this picture');
    expect(screen.getByRole('button').getAttribute('data-file-id')).toBe('7');
    expect(screen.queryByText('≈')).toBeNull();
  });

  it('shows ≈ in location mode when the file has near matches', () => {
    render(FileTile, { file: file(2), mode: 'location' });
    const badge = screen.getByText('≈');
    expect(badge.getAttribute('title')).toBe('This picture has near matches');
    expect(screen.queryByText('×2')).toBeNull();
    expect(screen.getByRole('button').getAttribute('data-file-id')).toBe('7');
    expect(screen.getByRole('button').hasAttribute('data-location-file-id')).toBe(false);
  });

  it('shows no badge in location mode for a file with one version', () => {
    render(FileTile, { file: file(1), mode: 'location' });
    expect(screen.getByRole('button').querySelector('.badge')).toBeNull();
  });
});
