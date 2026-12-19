<script lang="ts">
  import OutcomePill from './OutcomePill.svelte';
  import {
    prettyResult,
    sentParts,
    turnOf,
    turnView,
    type AppliedEntry,
    type Exchange,
  } from './exchangeView';

  let {
    exchange,
    previous = null,
    nextTurnLogged = false,
    entryShown = () => true,
  }: {
    exchange: Exchange;
    /** The turn before this one, when the log has it: it names the calls of the tool results. */
    previous?: Exchange | null;
    nextTurnLogged?: boolean;
    entryShown?: (entry: AppliedEntry) => boolean;
  } = $props();

  const turn = $derived(turnOf(exchange));
  const view = $derived(turnView(exchange));
  const shownCalls = $derived(view.calls.filter((call) => !call.entry || entryShown(call.entry)));
  const sent = $derived(sentParts(exchange.request.messages));
  const callNames = $derived(
    new Map(
      previous
        ? turnView(previous).calls.flatMap((call) => (call.id ? [[call.id, call.name]] : []))
        : [],
    ),
  );

  const usageText = $derived.by(() => {
    const usage = view.usage;
    if (!usage) return '';
    const parts: string[] = [];
    if (usage.prompt !== null) parts.push(`${usage.prompt} in`);
    if (usage.completion !== null) {
      const reasoning = usage.reasoning !== null ? ` (${usage.reasoning} reasoning)` : '';
      parts.push(`${usage.completion} out${reasoning}`);
    }
    return parts.length > 0 ? `${parts.join(' · ')} tokens` : '';
  });

  const roleLabel = (role: string, toolCallId: string | null): string => {
    if (role !== 'tool') return role.charAt(0).toUpperCase() + role.slice(1);
    const name = toolCallId ? callNames.get(toolCallId) : undefined;
    return `Tool result${name ? `: ${name}` : ''}${toolCallId ? ` (${toolCallId})` : ''}`;
  };

  const pretty = (value: unknown) => JSON.stringify(value, null, 2);
</script>

<section class="turn" aria-label={`Turn ${turn}`}>
  <header>
    <strong>Turn {turn}</strong>
    <span class="dim">
      {exchange.durationMs} ms{#if usageText}
        · {usageText}{/if}{#if exchange.response?.finish_reason}
        · {exchange.response.finish_reason}{/if}
    </span>
  </header>

  {#if exchange.note}
    <p class="dim">{exchange.note}</p>
  {/if}
  {#if exchange.error}
    <p class="error" role="alert">{exchange.error}</p>
  {/if}

  <details class="block sent" open={turn > 1}>
    <summary>Sent ({sent.length} {sent.length === 1 ? 'part' : 'parts'})</summary>
    {#each sent as part, i (i)}
      <div class="part">
        <h4>{roleLabel(part.role, part.toolCallId)}</h4>
        {#if part.kind === 'image'}
          <span class="image-marker">{part.text}</span>
        {:else}
          <pre>{part.role === 'tool' ? prettyResult(part.text) : part.text}</pre>
        {/if}
      </div>
    {/each}
  </details>

  {#if exchange.response}
    {#if view.reasoning}
      <div class="block reasoning">
        <h3>Reasoning</h3>
        <pre>{view.reasoning}</pre>
      </div>
    {/if}
    {#if view.output}
      <div class="block output">
        <h3>Output</h3>
        <pre>{view.output}</pre>
      </div>
    {/if}
  {/if}
  {#each shownCalls as call, i (i)}
    <div class="block call" aria-label={`Tool call ${call.name}`}>
      <div class="call-head">
        <h3>Tool call: <code>{call.name}</code></h3>
        {#if call.id}<span class="dim">{call.id}</span>{/if}
        {#if call.entry}<OutcomePill entry={call.entry} />{/if}
      </div>
      {#if call.args && call.args.length > 0}
        <dl class="args">
          {#each call.args as arg (arg.name)}
            <dt>{arg.name}</dt>
            <dd>{arg.value}</dd>
          {/each}
        </dl>
      {:else if call.rawArgs}
        <pre>{call.rawArgs}</pre>
      {:else}
        <p class="dim">No arguments</p>
      {/if}
      {#if call.result !== null}
        <h4>Result{nextTurnLogged ? ` (sent in turn ${turn + 1})` : ''}</h4>
        <pre>{prettyResult(call.result)}</pre>
      {:else if call.entry?.reason}
        <h4>Result</h4>
        <pre>{call.entry.reason}</pre>
      {/if}
    </div>
  {/each}
  {#if view.calls.length > shownCalls.length}
    <p class="dim">
      The filters hide {view.calls.length - shownCalls.length} of {view.calls.length} tool calls.
    </p>
  {/if}

  <details class="raw">
    <summary>Raw sent</summary>
    <pre>{pretty(exchange.request.messages)}</pre>
  </details>
  {#if exchange.response}
    <details class="raw">
      <summary>Raw received</summary>
      <pre>{pretty(exchange.response)}</pre>
    </details>
  {/if}
</section>

<style lang="scss">
  @use '../../../styles/variables' as *;

  .turn {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 0 8px 10px;
    border-left: 2px solid $color-border;

    header {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: $space-2;
      font-size: 13px;
      color: $color-text-strong;
    }
  }

  .dim {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    background: $color-sidebar-bg;
    border-left: 3px solid $color-border;
    border-radius: 2px;
  }

  .reasoning {
    border-left-color: $color-text-dim;

    pre {
      color: $color-text-inactive;
      font-style: italic;
    }
  }

  .output {
    border-left-color: $color-ok;
  }

  .call {
    border-left-color: $color-jobs-accent;
  }

  .call-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: $space-2;
  }

  .part + .part {
    margin-top: 6px;
  }

  .image-marker {
    display: inline-block;
    padding: 2px 6px;
    font-size: 11px;
    color: $color-text-inactive;
    background: $color-chip-bg;
    border-radius: 2px;
  }

  .args {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 10px;
    margin: 0;
    font-size: 12px;

    dt {
      color: $color-text-dim;
      font-family: monospace;
    }

    dd {
      margin: 0;
      color: $color-text-strong;
      white-space: pre-wrap;
      word-break: break-word;
    }
  }

  summary {
    cursor: pointer;
    font-size: 12px;
    color: $color-text-dim;
  }

  h3,
  h4 {
    margin: 0;
    font-size: 11px;
    font-weight: 500;
    color: $color-text-dim;
  }

  h3 code {
    color: $color-text-strong;
  }

  pre {
    margin: 2px 0 0;
    padding: 8px;
    max-height: 320px;
    overflow: auto;
    font-size: 11px;
    color: $color-text-strong;
    background: $color-chip-bg;
    white-space: pre-wrap;
    word-break: break-word;
  }
</style>
