import { describe, expect, it } from 'vitest';
import type { LibrarySummary } from '../../api';
import { jobCounters, jobLabel, jobSubtitle } from '../index';

const libraries: LibrarySummary[] = [
  {
    library_id: 3,
    name: 'Photos',
    root_path: '/data/photos',
    role: 'owner',
    permissions: { canRead: true, canCreateTag: true, canTagFiles: true, canManageLibrary: true },
  },
];

describe('auto-tag job type', () => {
  it('registers with a label', () => {
    expect(jobLabel('auto-tag')).toBe('Auto-tag');
  });

  it('describes library, tags, and selection', () => {
    const subtitle = jobSubtitle({
      type: 'auto-tag',
      options: {
        libraryId: 3,
        tags: [{ tagId: 1, tagName: 'cat' }, { tagId: 2 }],
        selection: { directories: ['.'], fileIds: [], ignorePaths: [] },
      },
      statusData: null,
      libraries,
    });
    expect(subtitle).toBe('Library: Photos / Tags: cat, #2 / Whole library');
  });

  it('reads counters from the status data and defaults to zero', () => {
    const counters = jobCounters({
      type: 'auto-tag',
      options: null,
      statusData: { state: 'running', imagesSent: 4, tagsApplied: 2 },
      libraries,
    });
    expect(counters.find((c) => c.label === 'Images sent')?.value).toBe(4);
    expect(counters.find((c) => c.label === 'Tags applied')?.value).toBe(2);
    expect(counters.find((c) => c.label === 'Request errors')?.value).toBe(0);
  });
});
