import { describe, expect, it } from 'vitest';
import { visibilityWarning } from './index';

describe('visibilityWarning', () => {
  const warning =
    'Some users who can see this automation do not have the library permission to run it.';

  it('warns when editors can see a library-scan automation', () => {
    expect(visibilityWarning('library-scan', 'editors', {})).toBe(warning);
  });

  it('accepts owners visibility for a library-scan automation', () => {
    expect(visibilityWarning('library-scan', 'owners', {})).toBeNull();
  });

  it('warns when all members can see a json-import automation', () => {
    expect(visibilityWarning('json-import', 'members', {})).toBe(warning);
  });

  it('accepts private visibility for a json-import automation', () => {
    expect(visibilityWarning('json-import', 'private', {})).toBeNull();
  });

  it('accepts an unknown job type', () => {
    expect(visibilityWarning('unknown-type', 'members', {})).toBeNull();
  });
});
