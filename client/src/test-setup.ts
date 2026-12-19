import '@testing-library/jest-dom/vitest';

// jsdom has no layout. ProseMirror (the wiki editor) measures text ranges to scroll the
// selection into view, so give ranges empty measurements.
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  const empty = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}
