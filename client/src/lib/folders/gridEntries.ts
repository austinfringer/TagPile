import type { FileEntry, FileSummary, FolderEntry, SearchEntry } from '../api';

function fileEntry(file: FileSummary): FileEntry {
  return {
    kind: 'file',
    locationId: file.coverLocationId,
    path: file.path,
    name: file.name,
    missing: file.missing,
    file,
    variantCount: file.variantCount,
  };
}

export function toGridEntries(entries: readonly SearchEntry[]): FolderEntry[] {
  return entries.map((entry): FolderEntry => {
    if (entry.kind === 'file') return fileEntry(entry.file);
    return {
      kind: 'set',
      setId: entry.setId,
      name: entry.name,
      path: `set:${entry.setId}`,
      members: entry.files.map(fileEntry),
    };
  });
}
