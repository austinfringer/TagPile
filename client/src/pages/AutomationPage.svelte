<script lang="ts">
  import { refreshSelectionAutomations } from '../lib/automations.svelte';
  import Button from '../lib/Button.svelte';
  import ConfirmationModal from '../lib/ConfirmationModal.svelte';
  import {
    AUTOMATION_VISIBILITIES,
    createAutomation,
    deleteAutomation,
    fetchAutomation,
    fetchCurrentUser,
    fetchLibraries,
    runAutomation,
    startJob,
    updateAutomation,
    type AutomationInput,
    type AutomationSummary,
    type AutomationVisibility,
    type LibrarySummary,
  } from '../lib/api';
  import { describeSelection, jobLabel, jobSubtitle, visibilityWarning } from '../lib/jobs';
  import type { JobDraft } from '../lib/jobs/JobDraft';
  import JobDraftForm from '../lib/jobs/JobDraftForm.svelte';
  import { goBack, navigate } from '../lib/router.svelte';
  import { showToast } from '../lib/toast.svelte';

  let { id }: { id: string | null } = $props();

  let isAdmin = $state<boolean | null>(null);
  let automation = $state<AutomationSummary | null>(null);
  let initialDraft = $state<JobDraft | undefined>(undefined);
  let libraries = $state<LibrarySummary[]>([]);
  let loadError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let ready = $state(false);
  let busy = $state(false);
  let confirmingDelete = $state(false);

  let name = $state('');
  let visibility = $state<AutomationVisibility>('private');
  let draft = $state<JobDraft | null>(null);

  const editable = $derived(isAdmin === true);
  const trimmedName = $derived(name.trim());

  function snapshot(
    n: string,
    v: AutomationVisibility,
    d: (Omit<JobDraft, 'options'> & { options: unknown }) | null,
  ): string {
    return JSON.stringify({
      name: n,
      visibility: v,
      jobType: d?.jobType,
      libraryId: d?.libraryId,
      options: d?.options,
      selection: d?.selection,
    });
  }

  const dirty = $derived(
    !editable
      ? false
      : automation === null
        ? true
        : snapshot(trimmedName, visibility, draft) !==
          snapshot(automation.name, automation.visibility, automation),
  );

  const warning = $derived(
    draft ? visibilityWarning(draft.jobType, visibility, draft.options) : null,
  );
  const canSave = $derived(draft !== null && trimmedName !== '' && !busy);
  const canRun = $derived(
    id !== null && !dirty && (automation?.selection?.directories.length ?? 0) > 0 && !busy,
  );
  const canRunOnce = $derived(
    draft !== null && (draft.selection?.directories.length ?? 0) > 0 && !busy,
  );

  function apply(loaded: AutomationSummary) {
    automation = loaded;
    name = loaded.name;
    visibility = loaded.visibility;
  }

  $effect(() => {
    void (async () => {
      try {
        const [user, libs] = await Promise.all([
          fetchCurrentUser(),
          fetchLibraries().catch(() => [] as LibrarySummary[]),
        ]);
        isAdmin = user.isAdmin;
        libraries = libs;
        if (id !== null) {
          const loaded = await fetchAutomation(id);
          apply(loaded);
          initialDraft = {
            jobType: loaded.jobType,
            libraryId: loaded.libraryId,
            options: (loaded.options ?? {}) as Record<string, unknown>,
            selection: loaded.selection,
          };
        }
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
      if (id === null) {
        const created = await createAutomation(d.libraryId, input(d));
        void refreshSelectionAutomations();
        showToast('Saved', 'success');
        navigate(`/automations/${created.id}`);
      } else {
        apply(await updateAutomation(id, input(d)));
        void refreshSelectionAutomations();
        showToast('Saved', 'success');
      }
    });
  }

  function onRun() {
    if (id === null || !automation) return;
    const label = automation.name;
    void act(async () => {
      await runAutomation(id);
      showToast(`Queued ${label}`, 'success');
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

  async function onDelete() {
    if (id === null) return;
    await deleteAutomation(id);
    void refreshSelectionAutomations();
    navigate('/jobs');
  }

  const libraryName = $derived(
    libraries.find((lib) => lib.library_id === automation?.libraryId)?.name ?? '',
  );
</script>

<div class="detail">
  <nav class="breadcrumb">
    <button type="button" onclick={() => goBack('/jobs')}>← Back</button>
  </nav>

  {#if loadError}
    <p class="error">{loadError}</p>
  {:else if !ready && !(id === null && isAdmin === false)}
    <p class="placeholder">Loading automation…</p>
  {:else if id === null && !editable}
    <p class="placeholder">Only admins can create automations.</p>
  {:else}
    <h1>{automation?.name ?? 'New automation'}</h1>

    {#if editable}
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
      </div>
    {:else if automation}
      <div class="readonly">
        <p class="subtitle">
          {jobSubtitle({
            type: automation.jobType,
            options: {
              ...(automation.options as Record<string, unknown>),
              libraryId: automation.libraryId,
              selection: automation.selection,
            },
            statusData: null,
            libraries,
          })}
        </p>
        <dl>
          <dt>Name</dt>
          <dd>{automation.name}</dd>
          <dt>Job type</dt>
          <dd>{jobLabel(automation.jobType)}</dd>
          <dt>Library</dt>
          <dd>{libraryName}</dd>
          <dt>Selection</dt>
          <dd>{describeSelection({ selection: automation.selection }) ?? 'None'}</dd>
        </dl>
      </div>
    {/if}

    {#if actionError}
      <p class="error">{actionError}</p>
    {/if}

    <div class="buttons">
      {#if editable}
        <Button label="Save" accent disabled={!canSave} onclick={onSave} />
      {/if}
      {#if id !== null}
        <span title={dirty ? 'Save your changes first' : undefined}>
          <Button label="Run" disabled={!canRun} onclick={onRun} />
        </span>
      {/if}
      {#if editable}
        <Button label="Run once" disabled={!canRunOnce} onclick={onRunOnce} />
      {/if}
      {#if editable && id !== null}
        <Button label="Delete" onclick={() => (confirmingDelete = true)} />
      {/if}
    </div>
  {/if}
</div>

{#if confirmingDelete}
  <ConfirmationModal
    title="Delete automation"
    message="This deletes the automation. Jobs that ran from it stay in the list."
    confirmLabel="Delete"
    onConfirm={onDelete}
    onCancel={() => (confirmingDelete = false)}
  />
{/if}

<style lang="scss">
  @use '../styles/variables' as *;

  .detail {
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 20px;
    background: $color-shell-bg;
    min-height: 100vh;
  }

  .breadcrumb button {
    padding: 0;
    font-family: inherit;
    font-size: 13px;
    color: $color-text-dim;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      color: $color-text-strong;
    }
  }

  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    color: $color-jobs-accent;
  }

  .form,
  .readonly {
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

  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 16px;
    margin: 0;
    font-size: 13px;
  }

  dt {
    color: $color-text-dim;
  }

  dd {
    margin: 0;
    color: $color-text-strong;
  }

  .subtitle,
  .placeholder,
  .warning,
  .error {
    margin: 0;
    font-size: 13px;
  }

  .subtitle,
  .placeholder {
    color: $color-text-dim;
  }

  .warning {
    color: $color-jobs-accent;
  }

  .error {
    color: $color-error;
  }

  .buttons {
    display: flex;
    gap: 8px;
  }
</style>
