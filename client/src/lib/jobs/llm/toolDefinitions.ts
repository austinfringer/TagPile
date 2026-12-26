import type { LlmToolDefinition } from '../../api';

export function customDescriptions(
  drafts: Record<string, string>,
  defaults: LlmToolDefinition[],
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, text] of Object.entries(drafts)) {
    const trimmed = text.trim();
    const fallback = defaults.find((tool) => tool.function.name === name)?.function.description;
    if (trimmed !== '' && trimmed !== fallback?.trim()) result[name] = trimmed;
  }
  return result;
}

export function previewTools(
  defaults: LlmToolDefinition[],
  names: string[],
  drafts: Record<string, string>,
): LlmToolDefinition[] {
  return names.flatMap((name) => {
    const tool = defaults.find((entry) => entry.function.name === name);
    if (!tool) return [];
    const draft = drafts[name]?.trim() ?? '';
    return [
      {
        ...tool,
        function: {
          ...tool.function,
          description: draft !== '' ? draft : tool.function.description,
        },
      },
    ];
  });
}
