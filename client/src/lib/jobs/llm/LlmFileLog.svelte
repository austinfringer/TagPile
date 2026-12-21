<script lang="ts">
  import { previewSource } from '../../previews.svelte';
  import { openInNewTab } from '../../router.svelte';
  import LlmTurn from './LlmTurn.svelte';
  import OutcomePill from './OutcomePill.svelte';
  import { appliedTags, turnOf, type AppliedEntry, type FileLog } from './exchangeView';

  let {
    log,
    entryShown = () => true,
    filtering = false,
  }: {
    log: FileLog;
    entryShown?: (entry: AppliedEntry) => boolean;
    /** When true, only the turns with an entry that `entryShown` accepts show. */
    filtering?: boolean;
  } = $props();

  const source = $derived(previewSource(log.fileId));
  const shownTurns = $derived(
    filtering ? log.turns.filter((turn) => turn.applied.some(entryShown)) : log.turns,
  );
  const entries = $derived(log.turns.flatMap((turn) => turn.applied));
  const tags = $derived(appliedTags(log));
  const summary = $derived.by(() => {
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const parts = [count(log.turns.length, 'turn', 'turns')];
    parts.push(count(entries.length, 'tool call', 'tool calls'));
    const invalid = entries.filter((e) => e.outcome === 'invalid').length;
    if (invalid > 0) parts.push(`${invalid} invalid`);
    const unsure = entries.filter((e) => e.unsure && e.outcome !== 'invalid').length;
    if (unsure > 0) parts.push(`${unsure} unsure`);
    const errors = log.turns.filter((turn) => turn.error).length;
    if (errors > 0) parts.push(count(errors, 'error', 'errors'));
    const ms = log.turns.reduce((sum, turn) => sum + turn.durationMs, 0);
    parts.push(`${ms} ms`);
    return parts.join(' · ');
  });
</script>

<details class="file" aria-label={`Requests for ${log.path}`}>
  <summary>
    <span class="thumb">
      {#if source}<img src={source} alt="" />{/if}
    </span>
    <span class="title">
      <strong>{log.path}</strong>
      <span class="dim" class:has-error={log.turns.some((turn) => turn.error)}>{summary}</span>
      {#if tags.length > 0}
        <span class="applied" aria-label={`Tags applied to ${log.path}`}>
          {#each tags as entry, i (i)}
            <OutcomePill {entry} withOutcome={false} />
          {/each}
        </span>
      {/if}
    </span>
    <button
      type="button"
      class="open-file"
      data-context="file"
      data-file-id={log.fileId}
      data-file-name={log.path}
      onclick={(event) => {
        event.preventDefault();
        openInNewTab(`/files/${log.fileId}`);
      }}
    >
      View file
    </button>
  </summary>
  <div class="turns">
    {#if log.earlierTurnsMissing}
      <p class="dim">
        The log does not have turns 1 to {turnOf(log.turns[0]!) - 1}: it keeps only the latest
        requests.
      </p>
    {/if}
    {#each shownTurns as exchange (exchange)}
      {@const index = log.turns.indexOf(exchange)}
      {@const previous = log.turns[index - 1]}
      {@const next = log.turns[index + 1]}
      <LlmTurn
        {exchange}
        previous={previous && turnOf(previous) === turnOf(exchange) - 1 ? previous : null}
        nextTurnLogged={next !== undefined && turnOf(next) === turnOf(exchange) + 1}
        {entryShown}
      />
    {/each}
  </div>
</details>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .file {
    padding: 8px 10px;
    background: $color-panel-bg;
    border-radius: 2px;

    > summary {
      display: flex;
      align-items: center;
      gap: $space-2;
      cursor: pointer;
    }
  }

  .thumb {
    flex: none;
    width: 48px;
    height: 48px;
    background: $color-chip-bg;

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .title {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    font-size: 13px;
    color: $color-text-strong;
    word-break: break-all;
  }

  .dim {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .applied {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
    word-break: normal;
  }

  //The turns show each call when the file is open.
  .file[open] .applied {
    display: none;
  }

  .has-error {
    color: $color-error;
  }

  .open-file {
    flex: none;
    padding: 0;
    font-family: inherit;
    font-size: 12px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
      text-decoration: underline;
    }
  }

  .turns {
    display: flex;
    flex-direction: column;
    gap: $space-2;
    margin-top: $space-2;
  }
</style>
