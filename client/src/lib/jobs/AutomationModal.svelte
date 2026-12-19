<script lang="ts">
  import { refreshSelectionAutomations } from '../automations.svelte';
  import Button from '../Button.svelte';
  import {
    AUTOMATION_VISIBILITIES,
    createAutomation,
    fetchAutomation,
    startJob,
    updateAutomation,
    type AutomationInput,
    type AutomationSummary,
    type AutomationVisibility,
  } from '../api';
  import { showToast } from '../toast.svelte';
  import { visibilityWarning } from './registry';
  import type { JobDraft } from './JobDraft';
  import JobDraftForm from './JobDraftForm.svelte';

  /** A full-page dialog that creates an automation (`id` null) or edits a saved one.
   *  Only admins open it. */
  let {
    id,
    onSaved,
    onClose,
  }: {
    id: string | null;
    /** Called after a save, before the dialog closes. */
    onSaved: (automation: AutomationSummary) => void;
    onClose: () => void;
  } = $props();

  let automation = $state<AutomationSummary | null>(null);
  let initialDraft = $state<JobDraft | undefined>(undefined);
  let loadError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let ready = $state(false);
  let busy = $state(false);

  let name = $state('');
  let visibility = $state<AutomationVisibility>('private');
  let draft = $state<JobDraft | null>(null);

  const trimmedName = $derived(name.trim());
  const title = $derived(
    id === null ? 'New automation' : `Edit ${automation?.name ?? 'automation'}`,
  );
  const warning = $derived(
    draft ? visibilityWarning(draft.jobType, visibility, draft.options) : null,
  );
  const canSave = $derived(draft !== null && trimmedName !== '' && !busy);
  const canRunOnce = $derived(
    draft !== null && (draft.selection?.directories.length ?? 0) > 0 && !busy,
  );

  $effect(() => {
    const automationId = id;
    if (automationId === null) {
      ready = true;
      return;
    }
    void (async () => {
      try {
        const loaded = await fetchAutomation(automationId);
        automation = loaded;
        name = loaded.name;
        visibility = loaded.visibility;
        initialDraft = {
          jobType: loaded.jobType,
          libraryId: loaded.libraryId,
          options: (loaded.options ?? {}) as Record<string, unknown>,
          selection: loaded.selection,
        };
        ready = true;
      } catch (e) {
        loadError = e instanceof Error ? e.message : String(e);
      }
    })();
  });

  async function act(action: () => Promise<void>) {
    busy = true;
    actionError = null;
    try {
      await action();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      actionError = message;
      showToast(message, 'error');
    } finally {
      busy = false;
    }
  }

  function input(d: JobDraft): AutomationInput {
    return {
      name: trimmedName,
      jobType: d.jobType,
      options: d.options,
      selection: d.selection,
      visibility,
    };
  }

  function onSave() {
    const d = draft;
    if (!d) return;
    void act(async () => {
      const saved =
        id === null
          ? await createAutomation(d.libraryId, input(d))
          : await updateAutomation(id, input(d));
      void refreshSelectionAutomations();
      showToast('Saved', 'success');
      onSaved(saved);
      onClose();
    });
  }

  function onRunOnce() {
    const d = draft;
    if (!d?.selection) return;
    const selection = { ...d.selection, fileIds: [] };
    void act(async () => {
      await startJob(d.jobType, { ...d.options, libraryId: d.libraryId, selection });
      showToast('Queued job', 'success');
    });
  }
</script>

<div class="overlay" role="presentation">
  <div class="modal" role="dialog" aria-modal="true" aria-label={title}>
    <header>
      <p class="modal-title">{title}</p>
      <div class="actions">
        <Button label="Cancel" onclick={onClose} />
        {#if ready}
          <Button label="Run once" disabled={!canRunOnce} onclick={onRunOnce} />
          <Button label="Save" accent disabled={!canSave} onclick={onSave} />
        {/if}
      </div>
    </header>
    <div class="body">
      {#if loadError}
        <p class="error">{loadError}</p>
      {:else if !ready}
        <p class="placeholder">Loading automation…</p>
      {:else}
        <div class="form">
          <label class="field">
            <span class="label">Name</span>
            <input type="text" bind:value={name} required aria-label="Name" />
          </label>

          <label class="field">
            <span class="label">Visible to</span>
            <select bind:value={visibility} aria-label="Visible to">
              {#each AUTOMATION_VISIBILITIES as item (item.value)}
                <option value={item.value}>{item.label}</option>
              {/each}
            </select>
          </label>
          {#if warning}
            <p class="warning">{warning}</p>
          {/if}

          <JobDraftForm
            initial={initialDraft}
            libraryLocked={id !== null}
            onChange={(d) => (draft = d)}
          />

          {#if actionError}
            <p class="error">{actionError}</p>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

<style lang="scss">
  @use '../../styles/variables' as *;

  /* Under ConfirmationModal (100) and BrowseFilesModal (110), which the form can open. */
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgb(0 0 0 / 60%);
  }

  .modal {
    display: flex;
    flex-direction: column;
    width: min(1400px, 94vw);
    height: 90vh;
    background: $color-shell-bg;
    border-radius: 2px;
    overflow: hidden;
  }

  header {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 10px 16px;
    background: $color-panel-bg;
  }

  .modal-title {
    flex: 1;
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: $color-jobs-accent;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .body {
    flex: 1;
    min-height: 0;
    padding: 20px;
    overflow-y: auto;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-width: 640px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .label {
    font-size: 11px;
    color: $color-text-dim;
  }

  input,
  select {
    width: 100%;
    padding: 10px 12px;
    font-family: inherit;
    font-size: 13px;
    color: $color-text-strong;
    background: $color-chip-bg;
    border: 0;
    border-radius: 2px;
  }

  .placeholder,
  .warning,
  .error {
    margin: 0;
    font-size: 13px;
  }

  .placeholder {
    color: $color-text-dim;
  }

  .warning {
    color: $color-jobs-accent;
  }

  .error {
    color: $color-error;
  }
</style>
