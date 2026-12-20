import { describe, expect, it } from 'vitest';
import type { FileDetailLocation } from '../api';
import { clusterLocations } from './clusters';

function loc(id: number, path: string, hash: string, extra: Partial<FileDetailLocation> = {}) {
  return {
    locationId: id,
    path,
    missing: false,
    extension: 'jpg',
    type: 'image',
    createdAt: null,
    modifiedAt: null,
    contentHash: hash,
    size: 100 + id,
    width: 10,
    height: 20,
    isCover: false,
    ...extra,
  } satisfies FileDetailLocation;
}

describe('clusterLocations', () => {
  it('groups byte-identical locations into one cluster', () => {
    const clusters = clusterLocations([
      loc(1, 'b.jpg', 'h1'),
      loc(2, 'a.jpg', 'h1'),
      loc(3, 'c.jpg', 'h2'),
    ]);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]!.locations.map((l) => l.path)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('puts the cover cluster first, then orders by first path', () => {
    const clusters = clusterLocations([
      loc(1, 'a.jpg', 'h1'),
      loc(2, 'b.jpg', 'h2'),
      loc(3, 'z.jpg', 'h3', { isCover: true }),
    ]);
    expect(clusters.map((c) => c.contentHash)).toEqual(['h3', 'h1', 'h2']);
    expect(clusters[0]!.isCover).toBe(true);
    expect(clusters[1]!.isCover).toBe(false);
  });

  it('keeps missing locations in their cluster and copies size and pixels', () => {
    const [cluster] = clusterLocations([
      loc(1, 'a.jpg', 'h1', { missing: true, width: null, height: null }),
    ]);
    expect(cluster!.locations[0]!.missing).toBe(true);
    expect(cluster!.size).toBe(101);
    expect(cluster!.width).toBeNull();
  });

  it('returns no clusters for no locations', () => {
    expect(clusterLocations([])).toEqual([]);
  });
});
