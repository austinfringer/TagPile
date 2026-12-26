import '@testing-library/jest-dom/vitest';

if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  const empty = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = empty;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}
