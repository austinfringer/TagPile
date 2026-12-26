<script lang="ts">
  import {
    ApiError,
    deleteFileSet,
    detachLocation,
    fetchFile,
    fetchFileSets,
    removeFilesFromSet,
    fetchLibraries,
    fileContentUrl,
    locationPreviewUrl,
    setCover,
    type FileDetail,
    type FileSetInfo,
    type FileDetailLocation,
  } from '../lib/api';
  import { viewerKind } from '../lib/browse/viewers';
  import {
    notifyRelationshipChanged,
    relationshipStamp,
    resolveLibraryId,
    setActiveLibraryId,
  } from '../lib/contextmenu/contextmenu.svelte';
  import { chooseLibrary } from '../lib/libraryChoice.svelte';
  import { parentPath } from '../lib/folders/path';
  import { clusterLocations, type LocationCluster } from '../lib/files/clusters';
  import { extensionLabel, formatBytes } from '../lib/format';
  import { ensurePreviews, previewSource } from '../lib/previews.svelte';
  import { goBack, navigate } from '../lib/router.svelte';
  import FileTagList from '../lib/tag/FileTagList.svelte';
  import { notifySetsChanged, setsStamp } from '../lib/setsStamp.svelte';
  import { showToast } from '../lib/toast.svelte';
  import { tagStore } from '../lib/tagStore.svelte';

  let { id, libraryId = null }: { id: string | number; libraryId?: number | null } = $props();

  const fileId = $derived(typeof id === 'number' ? id : Number(id));

  let detail = $state<FileDetail | null>(null);
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  let loadedLibraryId = $state<number | null>(null);
  let contentFailed = $state(false);

  const tagInfo = tagStore();

  let lastSeenStamp = -1;

  const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404;

  async function loadFile(explicit: number | null, fId: number) {
    const preferred = await resolveLibraryId(explicit);
    try {
      return { libraryId: preferred, result: await fetchFile(preferred, fId) };
    } catch (notFound) {
      if (explicit !== null || !isNotFound(notFound)) throw notFound;
      for (const { library_id: other } of await fetchLibraries()) {
        if (other === preferred) continue;
        try {
          return { libraryId: other, result: await fetchFile(other, fId) };
        } catch (e) {
          if (!isNotFound(e)) throw e;
        }
      }
      throw notFound;
    }
  }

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
        const { libraryId: resolved, result } = await loadFile(explicit, fId);
        if (!cancelled) {
          setActiveLibraryId(resolved);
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

  const clusters = $derived(detail ? clusterLocations(detail.locations) : []);

  let canTag = $state(false);
  let busy = $state(false);
  let brokenThumbs = $state<Record<string, boolean>>({});

  $effect(() => {
    const lib = loadedLibraryId;
    if (lib === null) return;
    let cancelled = false;
    fetchLibraries()
      .then((libs) => {
        if (!cancelled) {
          canTag = libs.find((l) => l.library_id === lib)?.permissions.canTagFiles ?? false;
        }
      })
      .catch(() => {
        if (!cancelled) canTag = false;
      });
    return () => {
      cancelled = true;
    };
  });

  let fileSets = $state<FileSetInfo[]>([]);

  $effect(() => {
    const lib = loadedLibraryId;
    const fId = fileId;
    setsStamp();
    relationshipStamp();
    if (lib === null) return;
    let cancelled = false;
    fetchFileSets(lib, fId)
      .then((sets) => {
        if (!cancelled) fileSets = sets;
      })
      .catch(() => {
        if (!cancelled) fileSets = [];
      });
    return () => {
      cancelled = true;
    };
  });

  const leaveSet = (set: FileSetInfo) => {
    const lib = loadedLibraryId;
    if (lib === null) return;
    return runChange(async () => {
      await removeFilesFromSet(lib, set.setId, [fileId]);
      notifySetsChanged();
    });
  };

  const dissolveSet = (set: FileSetInfo) => {
    const lib = loadedLibraryId;
    if (lib === null) return;
    const label = set.name || `set ${set.setId}`;
    if (!window.confirm(`Dissolve "${label}"? The ${set.fileIds.length} files stay.`)) return;
    return runChange(async () => {
      await deleteFileSet(lib, set.setId);
      notifySetsChanged();
    });
  };

  const firstPresent = (cluster: LocationCluster) => cluster.locations.find((l) => !l.missing);

  async function reload() {
    if (loadedLibraryId === null) return;
    detail = await fetchFile(loadedLibraryId, fileId);
  }

  async function runChange(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    try {
      await action();
      notifyRelationshipChanged();
      await reload();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      busy = false;
    }
  }

  const makeCover = (cluster: LocationCluster) => {
    const target = firstPresent(cluster);
    if (!target || loadedLibraryId === null) return;
    const lib = loadedLibraryId;
    return runChange(() => setCover(lib, fileId, target.locationId));
  };

  const detach = (cluster: LocationCluster) => {
    const target = cluster.locations[0];
    if (!target || loadedLibraryId === null) return;
    const lib = loadedLibraryId;
    return runChange(async () => {
      await detachLocation(lib, target.locationId);
    });
  };

  const apiPath = (location: { path: string }) => location.path.replace(/\\/g, '/');

  function openFolder(location: FileDetailLocation) {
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
              onTagClick={(tag) => {
                if (loadedLibraryId !== null) chooseLibrary(loadedLibraryId);
                navigate(`/tags/${tag.tagId}`);
              }}
            />
            <p class="hint">Right-click a tag to add a value or remove it from the file.</p>
          {/if}
        </section>
      </aside>
    </div>

    {#if fileSets.length > 0}
      <section class="panel" aria-label="Sets">
        <h2 class="section-title">Sets ({fileSets.length})</h2>
        {#each fileSets as set (set.setId)}
          <article class="set-row" aria-label="Set">
            <div class="set-body">
              <div class="set-name">{set.name || `Set ${set.setId}`}</div>
              <div class="set-members">
                {set.fileIds.length} files:
                {#each set.fileIds as memberId (memberId)}
                  {#if memberId === fileId}
                    <span class="status">This file</span>
                  {:else}
                    <a
                      href={`/files/${memberId}`}
                      onclick={(e) => {
                        e.preventDefault();
                        navigate(`/files/${memberId}`);
                      }}
                    >
                      #{memberId}
                    </a>
                  {/if}
                {/each}
              </div>
            </div>
            {#if canTag}
              <div class="cluster-actions">
                <button type="button" disabled={busy} onclick={() => leaveSet(set)}>
                  Detach from set
                </button>
                <button type="button" disabled={busy} onclick={() => dissolveSet(set)}>
                  Dissolve set
                </button>
              </div>
            {/if}
          </article>
        {/each}
      </section>
    {/if}

    <section class="panel" aria-label="Locations">
      <h2 class="section-title">Locations ({detail.locations.length})</h2>
      {#each clusters as cluster (cluster.contentHash)}
        {@const present = firstPresent(cluster)}
        <article class="cluster" class:cover={cluster.isCover} aria-label="Cluster">
          <div class="cluster-thumb">
            {#if present && !brokenThumbs[cluster.contentHash]}
              <img
                src={locationPreviewUrl(present.locationId)}
                alt=""
                onerror={() => (brokenThumbs[cluster.contentHash] = true)}
              />
            {:else}
              <span class="extension small">{cluster.locations[0]?.extension ?? '—'}</span>
            {/if}
          </div>
          <div class="cluster-body">
            <div class="cluster-head">
              {#if cluster.isCover}
                <span class="status">Cover</span>
              {/if}
              <span>{formatBytes(cluster.size)}</span>
              {#if cluster.width !== null && cluster.height !== null}
                <span>{cluster.width} × {cluster.height}</span>
              {/if}
            </div>
            <ul class="cluster-paths">
              {#each cluster.locations as location (location.locationId)}
                <li>
                  <button
                    type="button"
                    class="path"
                    title="Show the folder"
                    onclick={() => openFolder(location)}
                  >
                    {apiPath(location)}
                  </button>
                  {#if location.missing}
                    <span class="status missing">Missing</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
          {#if canTag && (!cluster.isCover || clusters.length > 1)}
            <div class="cluster-actions">
              {#if !cluster.isCover}
                <button
                  type="button"
                  disabled={busy || !present}
                  onclick={() => makeCover(cluster)}
                >
                  Make cover
                </button>
              {/if}
              {#if clusters.length > 1}
                <button type="button" disabled={busy} onclick={() => detach(cluster)}>
                  Detach
                </button>
              {/if}
            </div>
          {/if}
        </article>
      {/each}
    </section>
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

  .id-badge {
    font-family: $font-mono;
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

  .cluster {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    padding: 10px;
    background: $color-panel-bg;
    border: 1px solid transparent;
    border-radius: 2px;

    &.cover {
      border-color: $color-jobs-accent;
    }
  }

  .cluster-thumb {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 96px;
    height: 96px;
    overflow: hidden;
    background: #000;

    img {
      max-width: 100%;
      max-height: 100%;
    }
  }

  .extension.small {
    font-size: 16px;
  }

  .cluster-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    font-size: 12px;
  }

  .cluster-head {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .cluster-paths {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;

    li {
      display: flex;
      gap: 8px;
      align-items: center;
    }
  }

  .cluster-actions {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 6px;
  }

  .set-row {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    justify-content: space-between;
    font-size: 12px;
  }

  .set-name {
    font-weight: 600;
  }

  .set-members {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    color: $color-text-dim;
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
