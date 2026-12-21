<script lang="ts">
  import { refreshSelectionAutomations } from '../lib/automations.svelte';
  import Button from '../lib/Button.svelte';
  import ConfirmationModal from '../lib/ConfirmationModal.svelte';
  import JobCard from '../lib/JobCard.svelte';
  import Pill from '../lib/Pill.svelte';
  import {
    AUTOMATION_VISIBILITIES,
    deleteAutomation,
    deleteJob,
    fetchAutomations,
    fetchCurrentUser,
    fetchJobs,
    fetchLibraries,
    haltJob,
    runAutomation,
    type AutomationSummary,
    type JobSummary,
    type LibrarySummary,
  } from '../lib/api';
  import Tabs from '../lib/Tabs.svelte';
  import { jobCounters, jobElapsedMs, jobLabel, jobSubtitle } from '../lib/jobs';
  import AutomationModal from '../lib/jobs/AutomationModal.svelte';
  import { navigate, queryParam, setQueryParam } from '../lib/router.svelte';
  import { showToast } from '../lib/toast.svelte';

  let { pollMs = 2000 }: { pollMs?: number } = $props();

  let jobs = $state<JobSummary[] | null>(null);
  let jobsError = $state<string | null>(null);
  let libraries = $state<LibrarySummary[]>([]);
  let automations = $state<AutomationSummary[] | null>(null);
  let automationsError = $state<string | null>(null);
  let isAdmin = $state(false);

  type JobsTab = 'jobs' | 'automations';
  const uid = $props.id();
  /** The tab is in `?tab=`, so Back and a reload keep it. */
  const tab = $derived<JobsTab>(queryParam('tab') === 'automations' ? 'automations' : 'jobs');

  function selectTab(next: JobsTab) {
    setQueryParam('tab', next === 'jobs' ? null : next);
  }

  /** The automation in the dialog: 'new', a saved id, or null when the dialog is closed. */
  let editing = $state<string | null>(null);
  let deleting = $state<AutomationSummary | null>(null);

  async function refreshJobs() {
    try {
      jobs = await fetchJobs();
      jobsError = null;
    } catch (e) {
      jobsError = e instanceof Error ? e.message : String(e);
    }
  }

  $effect(() => {
    void refreshJobs();
    const timer = setInterval(() => void refreshJobs(), pollMs);
    return () => clearInterval(timer);
  });

  $effect(() => {
    fetchLibraries()
      .then((libs) => (libraries = libs))
      .catch(() => {});
  });

  $effect(() => {
    fetchCurrentUser()
      .then((user) => (isAdmin = user.isAdmin))
      .catch(() => (isAdmin = false));
  });

  async function refreshAutomations() {
    try {
      automations = await fetchAutomations();
      automationsError = null;
    } catch (e) {
      automationsError = e instanceof Error ? e.message : String(e);
    }
  }

  $effect(() => {
    void refreshAutomations();
  });

  async function onDeleteAutomation(a: AutomationSummary) {
    await deleteAutomation(a.id);
    deleting = null;
    void refreshSelectionAutomations();
    showToast('Deleted ' + a.name, 'success');
    await refreshAutomations();
  }

  const runningCount = $derived((jobs ?? []).filter((j) => j.status === 'running').length);
  const completedCount = $derived((jobs ?? []).filter((j) => j.status === 'complete').length);

  function subtitleFor(job: JobSummary): string {
    return jobSubtitle({
      type: job.type,
      options: job.options,
      statusData: job.statusData,
      libraries,
    });
  }

  function countersFor(job: JobSummary) {
    return jobCounters({
      type: job.type,
      options: job.options,
      statusData: job.statusData,
      libraries,
      elapsedMs: jobElapsedMs(job),
    });
  }

  async function onHalt(id: string) {
    try {
      await haltJob(id);
      await refreshJobs();
    } catch (e) {
      jobsError = e instanceof Error ? e.message : String(e);
    }
  }

  async function onDelete(id: string) {
    try {
      await deleteJob(id);
      await refreshJobs();
    } catch (e) {
      jobsError = e instanceof Error ? e.message : String(e);
    }
  }

  function libraryName(id: number): string {
    return libraries.find((l) => l.library_id === id)?.name ?? `Library ${id}`;
  }

  function visibilityLabel(value: string): string {
    return AUTOMATION_VISIBILITIES.find((v) => v.value === value)?.label ?? value;
  }

  function hasDefaultSelection(a: AutomationSummary): boolean {
    return a.selection !== null && a.selection.directories.length > 0;
  }

  async function onRun(a: AutomationSummary) {
    try {
      await runAutomation(a.id);
      showToast('Queued ' + a.name, 'success');
      await refreshJobs();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }
</script>

<div class="jobs-layout">
  <div class="jobs-content">
    <header class="jobs-header">
      <div class="title-block">
        <h1>Jobs</h1>
        <p class="description">
          Monitor server work chunks, halt long-running tasks, and keep saved automations.
        </p>
      </div>
      <div class="summary">
        <Pill label="{runningCount} running" accent={runningCount > 0} />
        <Pill label="{completedCount} completed" />
      </div>
    </header>

    <Tabs
      items={[
        { id: 'jobs', label: 'Queued jobs', count: jobs?.length },
        { id: 'automations', label: 'Automations', count: automations?.length },
      ]}
      active={tab}
      label="Jobs sections"
      idPrefix={uid}
      onSelect={selectTab}
    />

    <div class="tab-panel" role="tabpanel" id="{uid}-panel" aria-labelledby="{uid}-tab-{tab}">
      {#if tab === 'jobs'}
        {#if jobsError}
          <p class="error">{jobsError}</p>
        {:else if jobs === null}
          <p class="placeholder">Loading jobs…</p>
        {:else if jobs.length === 0}
          <p class="placeholder">No jobs yet. Run an automation to start one.</p>
        {:else}
          <div class="job-list">
            {#each jobs as job (job.id)}
              <JobCard
                {job}
                title={jobLabel(job.type)}
                subtitle={subtitleFor(job)}
                counters={countersFor(job)}
                href={`/jobs/${encodeURIComponent(job.id)}`}
                onOpen={() => navigate(`/jobs/${encodeURIComponent(job.id)}`)}
                onHalt={() => void onHalt(job.id)}
                onDelete={() => void onDelete(job.id)}
              />
            {/each}
          </div>
        {/if}
      {:else}
        {#if isAdmin}
          <div class="toolbar">
            <Button label="New automation" accent onclick={() => (editing = 'new')} />
          </div>
        {/if}
        {#if automationsError}
          <p class="error">{automationsError}</p>
        {:else if automations === null}
          <p class="placeholder">Loading automations…</p>
        {:else if automations.length === 0}
          <p class="placeholder">
            {isAdmin ? 'No automations yet.' : 'No automations are shared with you.'}
          </p>
        {:else}
          <div class="automation-list">
            {#each automations as a (a.id)}
              <div class="automation-row">
                <span class="automation-name">{a.name}</span>
                <span class="automation-meta">
                  {jobLabel(a.jobType)} · {libraryName(a.libraryId)} · {visibilityLabel(
                    a.visibility,
                  )}
                </span>
                <span
                  title={hasDefaultSelection(a)
                    ? undefined
                    : 'This automation runs from a file selection'}
                >
                  <Button
                    label="Run"
                    disabled={!hasDefaultSelection(a)}
                    onclick={() => void onRun(a)}
                  />
                </span>
                {#if a.canEdit}
                  <Button label="Edit" onclick={() => (editing = a.id)} />
                  <Button label="Delete" onclick={() => (deleting = a)} />
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  </div>
</div>

{#if editing !== null}
  <AutomationModal
    id={editing === 'new' ? null : editing}
    onSaved={() => void refreshAutomations()}
    onClose={() => (editing = null)}
  />
{/if}

{#if deleting}
  {@const target = deleting}
  <ConfirmationModal
    title="Delete automation"
    message="This deletes {target.name}. Jobs that ran from it stay in the list."
    confirmLabel="Delete"
    onConfirm={() => onDeleteAutomation(target)}
    onCancel={() => (deleting = null)}
  />
{/if}

<style lang="scss">
  @use '../styles/variables' as *;

  .jobs-layout {
    display: flex;
    min-height: 100vh;
    overflow-x: hidden;
  }

  .jobs-content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 20px;
    background: $color-shell-bg;
  }

  .jobs-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .title-block h1 {
    margin: 0 0 4px;
    font-size: 20px;
    font-weight: 600;
    color: $color-jobs-accent;
  }

  .description {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .summary {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .job-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .placeholder {
    margin: 0;
    font-size: 13px;
    color: $color-text-dim;
  }

  .error {
    margin: 0;
    font-size: 12px;
    color: $color-error;
  }

  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .toolbar {
    display: flex;
    justify-content: flex-end;
  }

  .automation-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .automation-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    background: $color-panel-bg;
    border-radius: 2px;

    &:hover {
      background: $color-chip-bg;
    }
  }

  .automation-name {
    font-size: 14px;
    font-weight: 600;
    color: $color-text-strong;
  }

  .automation-meta {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    color: $color-text-dim;
  }
</style>
