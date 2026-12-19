import { describe, expect, it } from 'vitest';
import type { LlmToolDefinition } from '../../api';
import { customDescriptions, previewTools } from './toolDefinitions';

const tool = (name: string, description: string): LlmToolDefinition => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object' } },
});
const defaults = [tool('add_tag', 'Add a tag.'), tool('get_tag', 'Find a tag.')];

describe('customDescriptions', () => {
  it('keeps only the descriptions that differ from the default', () => {
    expect(
      customDescriptions(
        { add_tag: ' Add a tag. ', get_tag: ' Look it up. ', recommend_tag: '  ' },
        defaults,
      ),
    ).toEqual({ get_tag: 'Look it up.' });
  });

  it('keeps a description when the defaults are not loaded', () => {
    expect(customDescriptions({ add_tag: 'Add a tag.' }, [])).toEqual({ add_tag: 'Add a tag.' });
  });
});

describe('previewTools', () => {
  it('gives the checked tools in order with the edited descriptions', () => {
    expect(
      previewTools(defaults, ['get_tag', 'add_tag'], { get_tag: 'Look.', add_tag: ' ' }),
    ).toEqual([tool('get_tag', 'Look.'), tool('add_tag', 'Add a tag.')]);
  });

  it('skips a tool with no default', () => {
    expect(previewTools(defaults, ['recommend_tag'], {})).toEqual([]);
  });
});
