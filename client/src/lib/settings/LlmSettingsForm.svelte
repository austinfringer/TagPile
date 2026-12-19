<script lang="ts">
  import {
    fetchLlmSettings,
    saveLlmSettings,
    testLlmSettings,
    type LlmSettings,
    type LlmTestResult,
  } from '../api';

  let baseUrl = $state('');
  let model = $state('');
  let apiKey = $state('');
  let timeoutSeconds = $state(120);
  let maxConcurrentRequests = $state(1);
  let hasApiKey = $state(false);
  let clearKey = $state(false);
  let saving = $state(false);
  let testing = $state(false);
  let error = $state<string | null>(null);
  let saved = $state(false);
  let testResult = $state<LlmTestResult | null>(null);

  function show(settings: LlmSettings) {
    baseUrl = settings.baseUrl;
    model = settings.model;
    timeoutSeconds = settings.timeoutSeconds;
    maxConcurrentRequests = settings.maxConcurrentRequests;
    hasApiKey = settings.hasApiKey;
    apiKey = '';
    clearKey = false;
  }

  $effect(() => {
    fetchLlmSettings()
      .then((settings) => {
        if (settings) show(settings);
      })
      .catch((e) => (error = e instanceof Error ? e.message : String(e)));
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    saved = false;
    error = null;
    testResult = null;
    try {
      show(
        await saveLlmSettings({
          baseUrl,
          model,
          timeoutSeconds: Number(timeoutSeconds),
          maxConcurrentRequests: Number(maxConcurrentRequests),
          ...(clearKey ? { apiKey: '' } : apiKey !== '' ? { apiKey } : {}),
        }),
      );
      saved = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }

  async function test() {
    testing = true;
    testResult = null;
    error = null;
    try {
      testResult = await testLlmSettings();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      testing = false;
    }
  }
</script>

<form class="llm-form" onsubmit={submit}>
  <label>
    <span>Endpoint</span>
    <input
      type="text"
      bind:value={baseUrl}
      placeholder="http://localhost:8080/v1"
      disabled={saving}
    />
  </label>
  <label>
    <span>Model</span>
    <input type="text" bind:value={model} disabled={saving} />
  </label>
  <label>
    <span>API key</span>
    <input
      type="password"
      autocomplete="off"
      bind:value={apiKey}
      placeholder={hasApiKey && !clearKey ? 'Leave empty to keep the saved key' : 'Optional'}
      disabled={saving || clearKey}
    />
  </label>
  {#if hasApiKey}
    <label class="checkbox-row">
      <input type="checkbox" bind:checked={clearKey} disabled={saving} />
      <span>A key is saved. Clear key on save.</span>
    </label>
  {/if}
  <label>
    <span>Timeout (seconds)</span>
    <input type="number" min="1" max="600" bind:value={timeoutSeconds} disabled={saving} />
  </label>
  <label>
    <span>Max concurrent requests</span>
    <input type="number" min="1" max="10" bind:value={maxConcurrentRequests} disabled={saving} />
  </label>
  <p class="hint">
    A single turn LLM job sends up to this many requests at the same time (1 to 10). For llama.cpp,
    set <code>--parallel</code> to the same number or more.
  </p>
  <p class="hint">
    The endpoint must be OpenAI compatible. For llama.cpp, start <code>llama-server</code> with
    <code>--jinja</code> (tool calls) and <code>--mmproj</code> (images).
  </p>
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  {#if saved}
    <p class="ok" role="status">Settings saved.</p>
  {/if}
  {#if testResult}
    {#if testResult.ok}
      <p class="ok" role="status">
        Connection works.
        {#if testResult.models && testResult.models.length > 0}
          Models: {testResult.models.join(', ')}
        {:else}
          The endpoint listed no models.
        {/if}
      </p>
    {:else}
      <p class="error" role="alert">Test failed: {testResult.error}</p>
    {/if}
  {/if}
  <div class="actions">
    <button type="submit" disabled={saving}>Save</button>
    <button type="button" disabled={saving || testing} onclick={test}>Test connection</button>
  </div>
</form>

<style lang="scss">
  @use '../../styles/variables' as *;

  .llm-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 420px;

    label {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12px;
      color: $color-text-dim;
    }

    .checkbox-row {
      flex-direction: row;
      align-items: center;
      gap: 6px;
    }

    input[type='text'],
    input[type='password'],
    input[type='number'] {
      padding: 6px 8px;
      font: inherit;
      color: $color-text-strong;
      background: $color-chip-bg;
      border: 0;
      border-radius: 2px;
    }

    .actions {
      display: flex;
      gap: 8px;
    }

    button {
      padding: 8px 12px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      color: $color-jobs-accent;
      background: $color-chip-bg;
      border: 0;
      border-radius: 2px;
      cursor: pointer;

      &:disabled {
        opacity: 0.5;
        cursor: wait;
      }
    }

    .hint,
    .error,
    .ok {
      margin: 0;
      font-size: 12px;
    }

    .hint {
      color: $color-text-dim;
    }

    .error {
      color: $color-error;
    }

    .ok {
      color: $color-ok;
    }
  }
</style>
