import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationSummary } from './api';
import { selectionAutomations, loadSelectionAutomations } from './automations.svelte';

function automation(id: string): AutomationSummary {
  return { id, name: `A${id}` } as AutomationSummary;
}

function reply(automations: AutomationSummary[]): Response {
  return new Response(JSON.stringify({ automations }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('selection automations cache', () => {
  afterEach(() => loadSelectionAutomations(null));

  it('requests the selection-accepting automations of the library', async () => {
    const fetchFn = vi.fn(async (_url: string) => reply([automation('1')]));
    await loadSelectionAutomations(3, fetchFn as unknown as typeof fetch);
    expect(fetchFn.mock.calls[0]![0]).toBe('/api/automations?libraryId=3&acceptsSelection=1');
    expect(selectionAutomations()?.map((a) => a.id)).toEqual(['1']);
  });

  it('drops a slow reply that a newer call has replaced', async () => {
    let release!: () => void;
    const slow = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(reply([automation('old')]));
        }),
    );
    const first = loadSelectionAutomations(1, slow as unknown as typeof fetch);
    await loadSelectionAutomations(2, (async () => reply([automation('new')])) as typeof fetch);
    release();
    await first;
    expect(selectionAutomations()?.map((a) => a.id)).toEqual(['new']);
  });

  it('gives an empty list on an error', async () => {
    await loadSelectionAutomations(
      1,
      (async () => new Response('{}', { status: 500 })) as typeof fetch,
    );
    expect(selectionAutomations()).toEqual([]);
  });
});
