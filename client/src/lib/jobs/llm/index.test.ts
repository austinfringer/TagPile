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

describe('llm job type', () => {
  it('registers with a label', () => {
    expect(jobLabel('llm')).toBe('LLM');
  });

  it('describes library, tags, and selection', () => {
    const subtitle = jobSubtitle({
      type: 'llm',
      options: {
        libraryId: 3,
        tools: ['add_tag'],
        tags: [{ tagId: 1, tagName: 'cat' }, { tagId: 2 }],
        selection: { directories: ['.'], fileIds: [], ignorePaths: [] },
      },
      statusData: null,
      libraries,
    });
    expect(subtitle).toBe(
      'Library: Photos / Tools: add_tag / Tags: cat, #2 / Max turns: 1 / Whole library',
    );
    expect(
      jobSubtitle({
        type: 'llm',
        options: { libraryId: 3, tools: ['get_tag'], tags: [], maxTurns: 4 },
        statusData: null,
        libraries,
      }),
    ).toContain('Tools: get_tag / Tags: None / Max turns: 4');
  });

  it('reads counters from the status data and defaults to zero', () => {
    const counters = jobCounters({
      type: 'llm',
      options: null,
      statusData: { state: 'running', imagesSent: 4, tagsApplied: 2 },
      libraries,
    });
    expect(counters.find((c) => c.label === 'Images sent')?.value).toBe(4);
    expect(counters.find((c) => c.label === 'Tags applied')?.value).toBe(2);
    expect(counters.find((c) => c.label === 'Request errors')?.value).toBe(0);
    expect(counters.find((c) => c.label === 'Files to review')?.value).toBe(0);
    expect(counters.find((c) => c.label === 'Tags recommended')?.value).toBe(0);
  });
});
