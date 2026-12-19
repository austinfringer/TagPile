import { describe, expect, it } from 'vitest';
import { entryPillLabel, fileSummary, formatProbability, sortedEntries } from './view';

describe('decision view', () => {
  it('formats probabilities', () => {
    expect(formatProbability(0.875)).toBe('87.5%');
    expect(formatProbability(null)).toBe('-');
  });

  it('labels pills', () => {
    expect(entryPillLabel({ tagId: 1, tag: 'cat', probability: 0.9, verdict: 'applied' })).toBe(
      'cat 90.0%',
    );
    expect(entryPillLabel({ tagId: 1, tag: 'cat', probability: null, verdict: 'refused' })).toBe(
      'cat (refused)',
    );
  });

  it('summarizes a file', () => {
    const log = {
      fileId: 1,
      path: 'a.png',
      durationMs: 420,
      state: [],
      skipped: ['dog'],
      entries: [
        { tagId: 1, tag: 'cat', probability: 0.9, verdict: 'applied' as const },
        { tagId: 2, tag: 'owl', probability: 0.6, verdict: 'uncertain' as const },
        { tagId: 3, tag: 'tabby', probability: 0.1, verdict: 'rejected' as const },
      ],
    };
    expect(fileSummary(log)).toBe('3 questions · 1 applied · 1 uncertain · 1 skipped · 420 ms');
    expect(fileSummary({ ...log, error: 'HTTP 402' })).toBe('Error · 420 ms');
    expect(fileSummary({ ...log, entries: [] })).toBe('1 tag on the file');
  });

  it('sorts the entries by probability', () => {
    const entries = sortedEntries([
      { tagId: 1, tag: 'a', probability: null, verdict: 'invalid' },
      { tagId: 2, tag: 'b', probability: 0.2, verdict: 'rejected' },
      { tagId: 3, tag: 'c', probability: 0.9, verdict: 'applied' },
    ]);
    expect(entries.map((e) => e.tag)).toEqual(['c', 'b', 'a']);
  });
});
