<script lang="ts">
  import {
    detachFile,
    fetchFile,
    fileContentUrl,
    setGroupPrimary,
    type FileDetail,
    type FileGroupMember,
    type FileLocation,
  } from '../lib/api';
  import { viewerKind } from '../lib/browse/viewers';
  import {
    notifyRelationshipChanged,
    relationshipStamp,
    resolveLibraryId,
  } from '../lib/contextmenu/contextmenu.svelte';
  import { parentPath } from '../lib/folders/path';
  import { extensionLabel, formatBytes, formatDateTime } from '../lib/format';
  import { ensurePreviews, previewSource } from '../lib/previews.svelte';
  import { goBack, navigate } from '../lib/router.svelte';
  import FileTagList from '../lib/tag/FileTagList.svelte';
  import { showToast } from '../lib/toast.svelte';
  import { tagStore } from '../lib/tagStore.svelte';

  let { id, libraryId = null }: { id: string | number; libraryId?: number | null } = $props();

  const fileId = $derived(typeof id === 'number' ? id : Number(id));

  let detail = $state<FileDetail | null>(null);
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  /** The library of the loaded file. The tag list loads its tag graph. */
  let loadedLibraryId = $state<number | null>(null);
  /** The browser could not load or decode the content. */
  let contentFailed = $state(false);

  const tagInfo = tagStore();

  // A tag change from the context menu bumps the stamp; reload without the loading state.
  let lastSeenStamp = -1;

  $effect(() => {
    const explicit = libraryId;
    const fId = fileId;
    const stamp = relationshipStamp();
    if (!Number.isInteger(fId) || fId <= 0) {
      loading = false;
      loadError = 'Invalid file ID';
      return;
    }
    if (lastSeenStamp === -1) loading = true;
    lastSeenStamp = stamp;
    let cancelled = false;
    (async () => {
      try {
        const resolved = await resolveLibraryId(explicit);
        const result = await fetchFile(resolved, fId);
        if (!cancelled) {
          detail = result;
          loadedLibraryId = resolved;
          loadError = null;
        }
      } catch (e) {
        if (!cancelled) loadError = e instanceof Error ? e.message : String(e);
      } finally {
        if (!cancelled) loading = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  const file = $derived(detail?.file ?? null);
  const kind = $derived(contentFailed || file?.missing ? 'none' : viewerKind(file ?? undefined));

  $effect(() => {
    if (Number.isInteger(fileId) && fileId > 0) return ensurePreviews([fileId]);
  });
  const preview = $derived(previewSource(fileId));

  const group = $derived(detail?.group ?? null);
  const memberIds = $derived(group ? group.members.map((m) => m.fileId) : []);
  $effect(() => {
    if (memberIds.length > 0) return ensurePreviews(memberIds);
  });

  /** The file name of the first location of a member. */
  function memberName(member: FileGroupMember): string {
    const first = member.locations[0];
    if (!first) return `File #${member.fileId}`;
    return apiPath(first).split('/').pop() || `File #${member.fileId}`;
  }

  let groupBusy = $state(false);

  async function changeGroup(action: 'primary' | 'detach', member: FileGroupMember) {
    if (loadedLibraryId === null || groupBusy) return;
    if (
      action === 'detach' &&
      !confirm('Detach this file? It keeps a copy of the tags and is not proposed again.')
    ) {
      return;
    }
    groupBusy = true;
    try {
      if (action === 'primary') {
        await setGroupPrimary(loadedLibraryId, member.fileId);
        showToast('The primary file changed', 'success');
      } else {
        await detachFile(loadedLibraryId, member.fileId);
        showToast('The file is detached', 'success');
      }
      notifyRelationshipChanged();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      groupBusy = false;
    }
  }

  /** The location path in the API form (`/` between segments). */
  const apiPath = (location: { path: string }) => location.path.replace(/\\/g, '/');

  function openFolder(location: FileLocation) {
    navigate(`/?path=${encodeURIComponent(parentPath(apiPath(location)))}`);
  }
</script>

<div class="file-detail-page">
  <nav class="breadcrumb">
    <button type="button" onclick={() => goBack('/')}>← Back</button>
  </nav>

  {#if loading}
    <p class="placeholder">Loading file…</p>
  {:else if loadError}
    <p class="error">{loadError}</p>
  {:else if file && detail}
    <header class="file-header">
      <h1 title={file.path}>{file.name}</h1>
      <span class="id-badge">#{file.fileId}</span>
      {#if file.missing}
        <span class="status missing">Missing</span>
      {/if}
      {#if kind !== 'none'}
        <a class="open-link" href={fileContentUrl(file.fileId)} target="_blank" rel="noopener">
          Open in new tab
        </a>
      {/if}
    </header>

    <div class="layout">
      <section class="viewer" aria-label="File content">
        {#if kind === 'image'}
          <img
            class="media"
            src={fileContentUrl(file.fileId)}
            alt={file.name}
            onerror={() => (contentFailed = true)}
          />
        {:else if kind === 'video'}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            class="media"
            src={fileContentUrl(file.fileId)}
            poster={preview ?? undefined}
            controls
            onerror={() => (contentFailed = true)}
          ></video>
        {:else if kind === 'audio'}
          <div class="fallback">
            <span class="extension">{extensionLabel(file)}</span>
            <audio src={fileContentUrl(file.fileId)} controls onerror={() => (contentFailed = true)}
            ></audio>
          </div>
        {:else}
          <div class="fallback">
            {#if preview}
              <img class="thumbnail" src={preview} alt={file.name} />
            {:else}
              <span class="extension">{extensionLabel(file)}</span>
            {/if}
            <p>
              {#if file.missing}
                Every location of this file is missing.
              {:else if contentFailed}
                The browser cannot show this file.
              {:else}
                There is no viewer for this file type.
              {/if}
            </p>
          </div>
        {/if}
      </section>

      <aside class="side">
        <section class="panel" aria-label="Metadata">
          <h2 class="section-title">Metadata</h2>
          <dl class="fields">
            <dt>File ID</dt>
            <dd>{file.fileId}</dd>
            <dt>Name</dt>
            <dd>{file.name}</dd>
            <dt>Type</dt>
            <dd>{file.type ?? '—'}</dd>
            <dt>Extension</dt>
            <dd>{file.extension ?? '—'}</dd>
            <dt>Size</dt>
            <dd title="{file.size} bytes">{formatBytes(file.size)} ({file.size} bytes)</dd>
            <dt>Hash</dt>
            <dd class="mono">{file.hash}</dd>
            <dt>Locations</dt>
            <dd>{file.locationCount}</dd>
          </dl>
        </section>

        <section class="panel" aria-label="Tags">
          <h2 class="section-title">Tags ({detail.instances.length})</h2>
          {#if detail.instances.length === 0}
            <p class="placeholder">This file has no tags.</p>
          {:else}
            <FileTagList
              instances={detail.instances}
              fileId={file.fileId}
              {tagInfo}
              libraryId={loadedLibraryId}
              onTagClick={(tag) => navigate(`/tags/${tag.tagId}`)}
            />
            <p class="hint">Right-click a tag to add a value or remove it from the file.</p>
          {/if}
        </section>
      </aside>
    </div>

    <section class="panel" aria-label="Locations">
      <h2 class="section-title">Locations ({detail.locations.length})</h2>
      {#each detail.locations as location (location.location_id)}
        <article class="location">
          <div class="location-head">
            <button
              type="button"
              class="path"
              title="Show the folder"
              onclick={() => openFolder(location)}
            >
              {apiPath(location)}
            </button>
            <span class="status" class:missing={location.missing}>
              {location.missing ? 'Missing' : 'Present'}
            </span>
          </div>
          <dl class="fields columns">
            <dt>Type</dt>
            <dd>{location.type ?? '—'}</dd>
            <dt>Extension</dt>
            <dd>{location.extension ?? '—'}</dd>
            <dt>Created</dt>
            <dd>{formatDateTime(location.created_at)}</dd>
            <dt>Modified</dt>
            <dd>{formatDateTime(location.modified_at)}</dd>
            <dt>Last seen</dt>
            <dd>{formatDateTime(location.last_seen)}</dd>
            <dt>Previous content</dt>
            <dd>
              {#if location.previous_file_id !== null}
                {@const previous = location.previous_file_id}
                <button type="button" class="link" onclick={() => navigate(`/files/${previous}`)}>
                  File #{previous}
                </button>
              {:else}
                —
              {/if}
            </dd>
          </dl>
        </article>
      {/each}
    </section>

    {#if group}
      <section class="panel" aria-label="Similar files">
        <h2 class="section-title">Similar files ({group.members.length})</h2>
        <p class="hint">These files are copies of one image. They share tags in this library.</p>
        {#each group.members as member (member.fileId)}
          {@const thumb = previewSource(member.fileId)}
          {@const name = memberName(member)}
          <article class="member" class:current={member.fileId === file.fileId}>
            <button
              type="button"
              class="member-thumb"
              title="Open this file"
              data-context="file"
              data-file-id={member.fileId}
              data-file-name={name}
              onclick={() => navigate(`/files/${member.fileId}`)}
            >
              {#if thumb}
                <img src={thumb} alt={name} />
              {:else}
                <span class="extension small">{member.extension ?? '?'}</span>
              {/if}
            </button>
            <div class="member-body">
              <div class="member-head">
                <strong>{name}</strong>
                {#if member.isPrimary}
                  <span class="status">Primary</span>
                {:else}
                  <span class="hint">distance {member.distance ?? '—'}</span>
                {/if}
              </div>
              <div class="hint">
                {member.width !== null && member.height !== null
                  ? `${member.width} × ${member.height}`
                  : '—'} · {member.extension ?? '—'} · {formatBytes(member.size)}
              </div>
              <ul class="member-locations">
                {#each member.locations as location (location.locationId)}
                  <li class:dim={location.missing} class="mono">{apiPath(location)}</li>
                {/each}
              </ul>
            </div>
            {#if !member.isPrimary}
              <div class="member-actions">
                <button
                  type="button"
                  disabled={groupBusy}
                  onclick={() => changeGroup('primary', member)}
                >
                  Make primary
                </button>
                <button
                  type="button"
                  disabled={groupBusy}
                  onclick={() => changeGroup('detach', member)}
                >
                  Detach
                </button>
              </div>
            {/if}
          </article>
        {/each}
      </section>
    {/if}
  {/if}
</div>

<style lang="scss">
  @use '../styles/variables' as *;

  .file-detail-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-height: 100vh;
    padding: 20px;
    background: $color-shell-bg;
    color: $color-text-strong;
  }

  .breadcrumb button,
  .link {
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

  .link {
    font-size: inherit;
    font-weight: inherit;
    color: $color-jobs-accent;
    text-decoration: underline;
  }

  .file-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;

    h1 {
      min-width: 0;
      margin: 0;
      overflow: hidden;
      font-size: 22px;
      font-weight: 600;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .id-badge,
  .mono {
    font-family: $font-mono;
  }

  .id-badge {
    font-size: 12px;
    color: $color-text-dim;
  }

  .open-link {
    margin-left: auto;
    font-size: 12px;
    color: $color-jobs-accent;
  }

  .status {
    padding: 2px 6px;
    font-size: 11px;
    font-weight: 600;
    color: $color-ok;
    background: $color-chip-bg;
    border-radius: 2px;

    &.missing {
      color: $color-error;
    }
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: 14px;
    align-items: start;

    @media (max-width: 900px) {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .viewer {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    height: min(70vh, 720px);
    overflow: hidden;
    background: #000;
    border-radius: 2px;
  }

  .media {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .fallback {
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: center;
    font-size: 13px;
    color: $color-text-dim;

    p {
      margin: 0;
    }

    audio {
      width: min(480px, 80vw);
    }
  }

  .thumbnail {
    max-width: 256px;
    max-height: 256px;
  }

  .extension {
    font-size: 48px;
    font-weight: 600;
  }

  .side {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    background: $color-sidebar-bg;
    border-radius: 2px;
  }

  .section-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .fields {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px 12px;
    margin: 0;
    font-size: 12px;

    dt {
      font-weight: 500;
      color: $color-text-dim;
    }

    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }

    &.columns {
      grid-template-columns: repeat(auto-fill, minmax(110px, auto) minmax(160px, 1fr));
    }
  }

  .location {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: $color-panel-bg;
    border-radius: 2px;
  }

  .location-head {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .path {
    min-width: 0;
    padding: 0;
    font-family: $font-mono;
    font-size: 12px;
    color: $color-text-strong;
    text-align: left;
    overflow-wrap: anywhere;
    background: none;
    border: 0;
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }
  }

  .member {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    padding: 10px;
    background: $color-panel-bg;
    border: 1px solid transparent;
    border-radius: 2px;

    &.current {
      border-color: $color-jobs-accent;
    }
  }

  .member-thumb {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 96px;
    height: 96px;
    padding: 0;
    overflow: hidden;
    color: inherit;
    background: #000;
    border: 0;
    cursor: pointer;

    img {
      max-width: 100%;
      max-height: 100%;
    }
  }

  .extension.small {
    font-size: 16px;
  }

  .member-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    font-size: 12px;
  }

  .member-head {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .member-locations {
    margin: 0;
    padding: 0;
    font-size: 11px;
    list-style: none;
    overflow-wrap: anywhere;

    .dim {
      opacity: 0.5;
    }
  }

  .member-actions {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 6px;
  }

  .placeholder,
  .hint {
    margin: 0;
    font-size: 12px;
    color: $color-text-dim;
  }

  .hint {
    font-size: 11px;
  }

  .error {
    margin: 0;
    font-size: 13px;
    color: $color-error;
  }
</style>
