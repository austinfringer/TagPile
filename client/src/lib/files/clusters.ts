import type { FileDetailLocation } from '../api';

export type LocationCluster = {
  contentHash: string;
  locations: FileDetailLocation[];
  isCover: boolean;
  size: number;
  width: number | null;
  height: number | null;
};

/** Groups locations by content hash. The cover cluster comes first, then by first path. */
export function clusterLocations(locations: readonly FileDetailLocation[]): LocationCluster[] {
  const byHash = new Map<string, LocationCluster>();
  for (const location of locations) {
    let cluster = byHash.get(location.contentHash);
    if (!cluster) {
      cluster = {
        contentHash: location.contentHash,
        locations: [],
        isCover: false,
        size: location.size,
        width: location.width,
        height: location.height,
      };
      byHash.set(location.contentHash, cluster);
    }
    cluster.locations.push(location);
    if (location.isCover) cluster.isCover = true;
  }
  const clusters = [...byHash.values()];
  for (const cluster of clusters) cluster.locations.sort((a, b) => a.path.localeCompare(b.path));
  clusters.sort((a, b) => {
    if (a.isCover !== b.isCover) return a.isCover ? -1 : 1;
    return a.locations[0]!.path.localeCompare(b.locations[0]!.path);
  });
  return clusters;
}
