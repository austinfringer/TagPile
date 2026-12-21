import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  addFileValue,
  applyTag,
  autocompleteQuery,
  batchUpdateFiles,
  createAutomation,
  createInvitation,
  createTag,
  deleteAutomation,
  deleteJob,
  deleteTag,
  fetchAutomation,
  fetchAutomations,
  fetchFile,
  fetchExemplars,
  setExemplar,
  removeExemplar,
  reorderExemplars,
  fetchHealth,
  fetchInvitations,
  fetchJob,
  fetchJobs,
  fetchLibraries,
  haltJob,
  listTags,
  login,
  queryFiles,
  redeem,
  refreshSession,
  removeTag,
  revokeInvitation,
  runAutomation,
  searchFiles,
  setTagComponent,
  setTagParent,
  startJob,
  updateAlias,
  updateAutomation,
  updateFileValue,
  updateTag,
  updateTagValue,
  deleteFileValue,
  listFolder,
  fetchFolderInfo,
  completeFolders,
  setFolderPreviews,
  clearFolderPreviews,
  resolveSelection,
  batchUpdateSelection,
  mergeFiles,
  setCover,
  detachLocation,
  locationContentUrl,
  locationPreviewUrl,
  fetchSimilarCandidates,
  undoMerge,
  unrejectCandidate,
  mergeCandidate,
  rejectCandidate,
} from './api';

const mockFetch = (status: number, body: unknown) =>
  vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('fetchHealth', () => {
  it('returns parsed health payload', async () => {
    const payload = { status: 'ok', version: '1.2.3', uptime: 42 };
    const fetchFn = mockFetch(200, payload);

    await expect(fetchHealth(fetchFn)).resolves.toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith('/api/health');
  });

  it('throws on non-2xx response', async () => {
    await expect(fetchHealth(mockFetch(503, {}))).rejects.toThrow('503');
  });
});

describe('login', () => {
  it('submits credentials to the login endpoint', async () => {
    const fetchFn = mockFetch(200, null);

    await expect(login('alice', 'secret', fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'secret' }),
    });
  });

  it('throws on rejected credentials', async () => {
    await expect(login('alice', 'wrong', mockFetch(401, {}))).rejects.toThrow('401');
  });

  it('does not attempt a refresh on failed login', async () => {
    const fetchFn = mockFetch(401, {});
    await expect(login('alice', 'wrong', fetchFn)).rejects.toThrow('401');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('redeem', () => {
  it('submits the invitation code and new credentials to the redeem endpoint', async () => {
    const fetchFn = mockFetch(200, null);

    await expect(redeem('CODE123', 'alice', 'secret', fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/invitation/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'CODE123', username: 'alice', password: 'secret' }),
    });
  });

  it('throws on an invalid or expired code', async () => {
    await expect(redeem('BAD', 'alice', 'secret', mockFetch(401, {}))).rejects.toThrow('401');
  });
});

describe('fetchLibraries', () => {
  it('returns the libraries list', async () => {
    const libraries = [{ library_id: 7, name: 'Photos' }];
    const fetchFn = mockFetch(200, { libraries });

    await expect(fetchLibraries(fetchFn)).resolves.toEqual(libraries);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries');
  });

  it('throws on non-2xx response', async () => {
    await expect(fetchLibraries(mockFetch(500, {}))).rejects.toThrow('500');
  });
});

describe('fetchJobs', () => {
  it('returns the jobs list', async () => {
    const jobs = [{ id: 'j1', type: 'library-scan' }];
    const fetchFn = mockFetch(200, { jobs });

    await expect(fetchJobs(fetchFn)).resolves.toEqual(jobs);
    expect(fetchFn).toHaveBeenCalledWith('/api/jobs');
  });

  it('throws on non-2xx response', async () => {
    await expect(fetchJobs(mockFetch(500, {}))).rejects.toThrow('500');
  });
});

describe('fetchJob', () => {
  it('fetches and escapes the id', async () => {
    const job = { id: 'a/b', type: 'library-scan' };
    const fetchFn = mockFetch(200, { job });

    await expect(fetchJob('a/b', fetchFn)).resolves.toEqual(job);
    expect(fetchFn).toHaveBeenCalledWith('/api/jobs/a%2Fb');
  });

  it('throws on non-2xx response', async () => {
    await expect(fetchJob('missing', mockFetch(404, {}))).rejects.toThrow('404');
  });
});

describe('startJob', () => {
  it('posts the type and options and returns the new id', async () => {
    const fetchFn = mockFetch(201, { id: 'new-id' });

    await expect(startJob('library-scan', { libraryId: 3 }, fetchFn)).resolves.toBe('new-id');
    expect(fetchFn).toHaveBeenCalledWith('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobType: 'library-scan', options: { libraryId: 3 } }),
    });
  });

  it('surfaces the server error message', async () => {
    await expect(startJob('nope', {}, mockFetch(400, { error: 'bad options' }))).rejects.toThrow(
      'bad options',
    );
  });
});

describe('haltJob', () => {
  it('PUTs to the job endpoint', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;

    await expect(haltJob('j1', fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/jobs/j1', { method: 'PUT' });
  });

  it('throws on non-2xx response', async () => {
    await expect(haltJob('j1', mockFetch(500, {}))).rejects.toThrow('500');
  });
});

describe('deleteJob', () => {
  it('DELETEs the job endpoint', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;

    await expect(deleteJob('j1', fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/jobs/j1', { method: 'DELETE' });
  });

  it('throws on non-2xx response', async () => {
    await expect(deleteJob('j1', mockFetch(404, {}))).rejects.toThrow('404');
  });
});

describe('session refresh', () => {
  const filesUrl = '/api/libraries/2/files';

  it('refreshSession POSTs to the refresh endpoint and resolves whether it succeeded', async () => {
    const okFetch = mockFetch(200, null);
    await expect(refreshSession(okFetch)).resolves.toBe(true);
    expect(okFetch).toHaveBeenCalledWith('/api/auth/refresh', { method: 'POST' });

    await expect(refreshSession(mockFetch(401, {}))).resolves.toBe(false);
  });

  it('refreshes the session and retries the request on a 401', async () => {
    const payload = { total: 1, files: [{ fileId: 3 }] };
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Invalid JWT' }), { status: 401 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));

    await expect(searchFiles(2, '', {}, fetchFn as unknown as typeof fetch)).resolves.toEqual(
      payload,
    );
    expect(fetchFn).toHaveBeenNthCalledWith(1, filesUrl);
    expect(fetchFn).toHaveBeenNthCalledWith(2, '/api/auth/refresh', { method: 'POST' });
    expect(fetchFn).toHaveBeenNthCalledWith(3, filesUrl);
  });

  it('surfaces the 401 when the refresh fails', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Invalid JWT' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Invalid refresh token' }), { status: 401 }),
      );

    await expect(searchFiles(2, '', {}, fetchFn as unknown as typeof fetch)).rejects.toThrow(
      'Invalid JWT',
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('shares one refresh across concurrent requests', async () => {
    let filesCalls = 0;
    const fetchFn = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/refresh') {
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      filesCalls += 1;
      const fresh =
        filesCalls > 2
          ? new Response(JSON.stringify({ total: 0, files: [] }), { status: 200 })
          : new Response(JSON.stringify({}), { status: 401 });
      return Promise.resolve(fresh);
    }) as unknown as typeof fetch;

    await Promise.all([searchFiles(2, '', {}, fetchFn), searchFiles(2, '', {}, fetchFn)]);
    const refreshCalls = vi
      .mocked(fetchFn)
      .mock.calls.filter(([url]) => String(url) === '/api/auth/refresh');
    expect(refreshCalls).toHaveLength(1);
  });
});

const noContent = () =>
  vi.fn().mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;

const jsonInit = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('automation calls', () => {
  const automation = {
    id: 'auto-1',
    libraryId: 7,
    name: 'Import sidecars',
    jobType: 'json-import',
    options: { path: 'author.name' },
    selection: { directories: ['2023'], ignorePaths: ['*.tmp'] },
    visibility: 'editors',
    createdBy: 'user-1',
    createdAt: '2026-10-23T00:00:00.000Z',
    updatedAt: '2026-10-23T00:00:00.000Z',
    acceptsFiles: true,
    acceptsDirectories: true,
    acceptsQuery: false,
    canEdit: true,
  };
  const input = {
    name: 'Import sidecars',
    jobType: 'json-import',
    options: { path: 'author.name' },
    selection: { directories: ['2023'], ignorePaths: ['*.tmp'] },
    visibility: 'editors' as const,
  };

  it('fetchAutomations GETs the automation list', async () => {
    const fetchFn = mockFetch(200, { automations: [automation] });

    await expect(fetchAutomations({}, fetchFn)).resolves.toEqual([automation]);
    expect(fetchFn).toHaveBeenCalledWith('/api/automations');
  });

  it('fetchAutomations builds the filter query', async () => {
    const fetchFn = mockFetch(200, { automations: [] });

    await fetchAutomations({ libraryId: 7, acceptsFiles: true }, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith('/api/automations?libraryId=7&acceptsFiles=1');
  });

  it('fetchAutomation GETs and escapes the id', async () => {
    const fetchFn = mockFetch(200, { automation });

    await expect(fetchAutomation('a/b', fetchFn)).resolves.toEqual(automation);
    expect(fetchFn).toHaveBeenCalledWith('/api/automations/a%2Fb');
  });

  it('createAutomation POSTs the library id and input', async () => {
    const fetchFn = mockFetch(201, { automation });

    await expect(createAutomation(7, input, fetchFn)).resolves.toEqual(automation);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/automations',
      jsonInit('POST', { libraryId: 7, ...input }),
    );
  });

  it('updateAutomation PUTs the input', async () => {
    const fetchFn = mockFetch(200, { automation });

    await expect(updateAutomation('auto-1', input, fetchFn)).resolves.toEqual(automation);
    expect(fetchFn).toHaveBeenCalledWith('/api/automations/auto-1', jsonInit('PUT', input));
  });

  it('deleteAutomation DELETEs the automation', async () => {
    const fetchFn = noContent();

    await expect(deleteAutomation('auto-1', fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/automations/auto-1', { method: 'DELETE' });
  });

  it('runAutomation POSTs the selection and returns the job id', async () => {
    const fetchFn = mockFetch(201, { id: 'job-1' });
    const selection = { fileIds: [1, 2], directories: ['2023'] };

    await expect(runAutomation('auto-1', selection, fetchFn)).resolves.toBe('job-1');
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/automations/auto-1/run',
      jsonInit('POST', selection),
    );
  });

  it('runAutomation sends an empty object for the default selection', async () => {
    const fetchFn = mockFetch(201, { id: 'job-1' });

    await expect(runAutomation('auto-1', {}, fetchFn)).resolves.toBe('job-1');
    expect(fetchFn).toHaveBeenCalledWith('/api/automations/auto-1/run', jsonInit('POST', {}));
  });

  it('throws the server error text from each function', async () => {
    const calls: (() => Promise<unknown>)[] = [
      () => fetchAutomations({}, mockFetch(403, { error: 'server error' })),
      () => fetchAutomation('auto-1', mockFetch(403, { error: 'server error' })),
      () => createAutomation(7, input, mockFetch(403, { error: 'server error' })),
      () => updateAutomation('auto-1', input, mockFetch(403, { error: 'server error' })),
      () => deleteAutomation('auto-1', mockFetch(403, { error: 'server error' })),
      () => runAutomation('auto-1', {}, mockFetch(403, { error: 'server error' })),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toThrow('server error');
    }
  });
});

describe('searchFiles', () => {
  it('GETs the files endpoint with query params', async () => {
    const payload = { total: 1, files: [{ fileId: 3, name: 'a.jpg' }] };
    const fetchFn = mockFetch(200, payload);

    await expect(searchFiles(7, 'cat & dog', { limit: 50, offset: 100 }, fetchFn)).resolves.toEqual(
      payload,
    );
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/7/files?q=cat+%26+dog&limit=50&offset=100',
    );
  });

  it('sends count=0 to skip the count', async () => {
    const fetchFn = mockFetch(200, { total: null, files: [] });

    await searchFiles(7, 'cat', { offset: 24, count: false }, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/7/files?q=cat&offset=24&count=0');
  });

  it('omits empty params', async () => {
    const fetchFn = mockFetch(200, { total: 0, files: [] });

    await searchFiles(7, '', {}, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/7/files');
  });

  it('surfaces the server error message as an ApiError', async () => {
    const err = await searchFiles(7, 'tag:(', {}, mockFetch(400, { error: 'Parse error' })).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe('Parse error');
    expect((err as ApiError).status).toBe(400);
  });

  it('falls back to a status message when the body has no error', async () => {
    await expect(searchFiles(7, 'x', {}, mockFetch(500, {}))).rejects.toThrow(
      'Failed to search files: 500',
    );
  });
});

describe('autocompleteQuery', () => {
  it('GETs the autocomplete endpoint', async () => {
    const payload = { from: 0, to: 2, completions: [{ text: 'cat', kind: 'tag', tagId: 1 }] };
    const fetchFn = mockFetch(200, payload);

    await expect(autocompleteQuery(2, 'ca', 10, fetchFn)).resolves.toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/autocomplete?q=ca&limit=10');
  });
});

describe('fetchFile', () => {
  it('GETs the file detail endpoint', async () => {
    const payload = { file: { fileId: 4, hash: 'h', size: 1 }, locations: [], instances: [] };
    const fetchFn = mockFetch(200, payload);

    await expect(fetchFile(2, 4, fetchFn)).resolves.toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/files/4');
  });
});

describe('queryFiles', () => {
  it('POSTs ids and include list', async () => {
    const payload = { files: [{ fileId: 1 }], notFound: [9] };
    const fetchFn = mockFetch(200, payload);

    await expect(queryFiles(2, [1, 9], ['instances'], fetchFn)).resolves.toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/files/query',
      jsonInit('POST', { ids: [1, 9], include: ['instances'] }),
    );
  });

  it('omits include when not given', async () => {
    const fetchFn = mockFetch(200, { files: [], notFound: [] });

    await queryFiles(2, [1], undefined, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/files/query',
      jsonInit('POST', { ids: [1] }),
    );
  });
});

describe('file tag calls', () => {
  it('applyTag PUTs with no body and resolves on 204', async () => {
    const fetchFn = noContent();

    await expect(applyTag(2, 4, 8, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/files/4/tags/8', { method: 'PUT' });
  });

  it('removeTag DELETEs the instance', async () => {
    const fetchFn = noContent();

    await expect(removeTag(2, 4, 8, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/files/4/tags/8', { method: 'DELETE' });
  });

  it('addFileValue POSTs the value and returns it', async () => {
    const value = { valueId: 11, kind: 'number', number: 5 };
    const fetchFn = mockFetch(201, { value });

    await expect(addFileValue(2, 4, 8, { kind: 'number', number: 5 }, fetchFn)).resolves.toEqual(
      value,
    );
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/files/4/tags/8/values',
      jsonInit('POST', { kind: 'number', number: 5 }),
    );
  });

  it('updateFileValue PATCHes the value and returns it', async () => {
    const value = { valueId: 11, kind: 'text', text: 'revised' };
    const fetchFn = mockFetch(200, { value });

    await expect(
      updateFileValue(2, 4, 11, { kind: 'text', text: 'revised' }, fetchFn),
    ).resolves.toEqual(value);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/files/4/values/11',
      jsonInit('PATCH', { kind: 'text', text: 'revised' }),
    );
  });

  it('deleteFileValue DELETEs the value and resolves on 204', async () => {
    const fetchFn = noContent();

    await expect(deleteFileValue(2, 4, 11, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/files/4/values/11', {
      method: 'DELETE',
    });
  });
});

describe('batchUpdateFiles', () => {
  const ops = [
    { op: 'tag' as const, tagId: 1 },
    { op: 'addValue' as const, tagId: 1, value: { kind: 'text' as const, text: 'x' } },
  ];

  it('POSTs file ids and ops and returns the files', async () => {
    const files = [{ fileId: 1 }, { fileId: 2 }];
    const fetchFn = mockFetch(200, { files });

    await expect(batchUpdateFiles(2, [1, 2], ops, fetchFn)).resolves.toEqual(files);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/files/batch',
      jsonInit('POST', { fileIds: [1, 2], ops }),
    );
  });

  it('sends no request and resolves empty for an empty file list', async () => {
    const fetchFn = mockFetch(200, { files: [] });

    await expect(batchUpdateFiles(2, [], ops, fetchFn)).resolves.toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('throws an ApiError with opIndex and fileId', async () => {
    const fetchFn = mockFetch(400, { error: 'Tag not found', opIndex: 1, fileId: 2 });
    const err = await batchUpdateFiles(2, [1, 2], ops, fetchFn).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toBeInstanceOf(Error);
    const apiErr = err as ApiError;
    expect(apiErr.message).toBe('Tag not found');
    expect(apiErr.status).toBe(400);
    expect(apiErr.opIndex).toBe(1);
    expect(apiErr.fileId).toBe(2);
    expect(apiErr.body).toEqual({ error: 'Tag not found', opIndex: 1, fileId: 2 });
  });

  it('leaves opIndex undefined when the server does not send it', async () => {
    const err = await batchUpdateFiles(2, [1], ops, mockFetch(403, { error: 'Forbidden' })).catch(
      (e: unknown) => e,
    );
    expect((err as ApiError).opIndex).toBeUndefined();
    expect((err as ApiError).fileId).toBeUndefined();
  });
});

describe('tag calls', () => {
  const detail = { tag: { tag_id: 5 }, aliases: [], instances: [] };

  it('listTags GETs with params', async () => {
    const fetchFn = mockFetch(200, { total: 0, tags: [] });

    await listTags(2, 'ca', { limit: 5 }, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/tags?q=ca&limit=5');
  });

  it('createTag POSTs the input and returns the tag detail', async () => {
    const fetchFn = mockFetch(201, { tag: detail });
    const input = { alias: 'cat', color: '#ff0000', parentId: 3 };

    await expect(createTag(2, input, fetchFn)).resolves.toEqual(detail);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/tags', jsonInit('POST', input));
  });

  it('createTag surfaces the server error', async () => {
    await expect(
      createTag(2, { alias: 'cat' }, mockFetch(409, { error: 'Alias already exists' })),
    ).rejects.toThrow('Alias already exists');
  });

  it('updateAlias PATCHes the alias and returns the tag detail', async () => {
    const fetchFn = mockFetch(200, { tag: detail });

    await expect(updateAlias(2, 5, 12, { primary: true }, fetchFn)).resolves.toEqual(detail);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/tags/5/aliases/12',
      jsonInit('PATCH', { primary: true }),
    );
  });

  it('setTagParent PUTs the options and resolves on 204', async () => {
    const fetchFn = noContent();

    await expect(setTagParent(2, 5, 6, { primary: true }, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/tags/5/parents/6',
      jsonInit('PUT', { primary: true }),
    );
  });

  it('setTagComponent PUTs the flags', async () => {
    const fetchFn = noContent();

    await setTagComponent(2, 5, 6, { recursive: true, attributed: false }, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/tags/5/components/6',
      jsonInit('PUT', { recursive: true, attributed: false }),
    );
  });

  it('deleteTag DELETEs the tag', async () => {
    const fetchFn = noContent();

    await expect(deleteTag(2, 5, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/tags/5', { method: 'DELETE' });
  });

  it('deleteTag falls back to a status message', async () => {
    await expect(deleteTag(2, 5, mockFetch(404, {}))).rejects.toThrow('Failed to delete tag: 404');
  });

  it('updateTagValue PATCHes the value and returns it', async () => {
    const value = { valueId: 15, kind: 'text', text: 'updated' };
    const fetchFn = mockFetch(200, { value });

    await expect(
      updateTagValue(2, 5, 15, { kind: 'text', text: 'updated' }, fetchFn),
    ).resolves.toEqual(value);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/tags/5/values/15',
      jsonInit('PATCH', { kind: 'text', text: 'updated' }),
    );
  });

  it('updateTag PATCHes wikiText and returns the tag detail', async () => {
    const fetchFn = mockFetch(200, { tag: detail });

    await expect(updateTag(2, 5, { wikiText: '# Notes' }, fetchFn)).resolves.toEqual(detail);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/tags/5',
      jsonInit('PATCH', { wikiText: '# Notes' }),
    );
  });
});

describe('invitation calls', () => {
  const sampleInvitation = {
    id: 'inv-1',
    createdAt: '2026-10-23T00:00:00.000Z',
    updatedAt: '2026-10-23T00:00:00.000Z',
    expiresAt: '2026-10-24T00:00:00.000Z',
    revoked: false,
    used: false,
    status: 'pending' as const,
    isAdmin: false,
    issuerId: 'u-1',
    issuerUsername: 'admin',
    claimantId: null,
    claimantUsername: null,
    libraryRoles: [{ libraryId: 1, libraryName: 'Photos', role: 'editor' as const }],
  };

  it('fetchInvitations GETs the invitations list', async () => {
    const fetchFn = mockFetch(200, { invitations: [sampleInvitation] });

    await expect(fetchInvitations(fetchFn)).resolves.toEqual([sampleInvitation]);
    expect(fetchFn).toHaveBeenCalledWith('/api/invitations');
  });

  it('createInvitation POSTs the payload and returns code and invitation', async () => {
    const created = { code: 'secret-code-123', invitation: sampleInvitation };
    const fetchFn = mockFetch(201, created);
    const input = {
      isAdmin: true,
      expiresInSeconds: 3600,
      libraryRoles: [{ libraryId: 1, role: 'editor' as const }],
    };

    await expect(createInvitation(input, fetchFn)).resolves.toEqual(created);
    expect(fetchFn).toHaveBeenCalledWith('/api/invitations', jsonInit('POST', input));
  });

  it('revokeInvitation POSTs to the revoke endpoint and returns updated invitation', async () => {
    const revoked = { ...sampleInvitation, revoked: true, status: 'revoked' as const };
    const fetchFn = mockFetch(200, { invitation: revoked });

    await expect(revokeInvitation('inv-1', fetchFn)).resolves.toEqual(revoked);
    expect(fetchFn).toHaveBeenCalledWith('/api/invitations/inv-1/revoke', { method: 'POST' });
  });
});

describe('folder and selection API', () => {
  const ok = (body: unknown, status = 200) =>
    vi
      .fn()
      .mockResolvedValue(
        new Response(status === 204 ? null : JSON.stringify(body), { status }),
      ) as unknown as typeof fetch;

  it('listFolder sends path, q, limit and offset', async () => {
    const payload = { path: 'a b', total: 0, entries: [] };
    const fetchFn = ok(payload);
    await expect(
      listFolder(3, 'a b', { q: 'cat', limit: 10, offset: 20 }, fetchFn),
    ).resolves.toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/3/folders?path=a+b&q=cat&limit=10&offset=20',
    );
  });

  it('listFolder keeps the root path out of the URL and throws ApiError on 404', async () => {
    const fetchFn = ok({ error: 'Folder not found' }, 404);
    await expect(listFolder(3, '', {}, fetchFn)).rejects.toMatchObject({ status: 404 });
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/3/folders');
  });

  it('fetchFolderInfo unwraps the folder', async () => {
    const folder = { path: 'a', name: 'a' };
    const fetchFn = ok({ folder });
    await expect(fetchFolderInfo(3, 'a', 'x', fetchFn)).resolves.toEqual(folder);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/3/folders/info?path=a&q=x');
  });

  it('completeFolders returns the names', async () => {
    const fetchFn = ok({ directories: ['one', 'two'] });
    await expect(completeFolders(3, 'a', 'o', 5, fetchFn)).resolves.toEqual(['one', 'two']);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/3/folders/complete?path=a&prefix=o&limit=5',
    );
  });

  it('setFolderPreviews and clearFolderPreviews', async () => {
    const put = ok(null, 204);
    await setFolderPreviews(3, 'a', [1, 2], put);
    expect(put).toHaveBeenCalledWith('/api/libraries/3/folders/previews', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'a', fileIds: [1, 2] }),
    });
    const del = ok(null, 204);
    await clearFolderPreviews(3, 'a', del);
    expect(del).toHaveBeenCalledWith('/api/libraries/3/folders/previews?path=a', {
      method: 'DELETE',
    });
  });

  it('resolveSelection and batchUpdateSelection post the selection', async () => {
    const resolve = ok({ total: 2, files: [] });
    await expect(
      resolveSelection(3, { directories: ['a'], query: 'q' }, 0, resolve),
    ).resolves.toEqual({ total: 2, files: [] });
    expect(resolve).toHaveBeenCalledWith('/api/libraries/3/selection/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selection: { directories: ['a'], query: 'q' }, limit: 0 }),
    });
    const batch = ok({ fileCount: 4 });
    await expect(
      batchUpdateSelection(3, { fileIds: [1] }, [{ op: 'tag', tagId: 9 }], batch),
    ).resolves.toEqual({ fileCount: 4 });
    expect(batch).toHaveBeenCalledWith('/api/libraries/3/selection/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selection: { fileIds: [1] }, ops: [{ op: 'tag', tagId: 9 }] }),
    });
  });

  it('runAutomation sends the query and fetchAutomations the acceptsSelection filter', async () => {
    const run = ok({ id: 'job1' });
    await expect(runAutomation('a1', { directories: ['x'], query: 'q' }, run)).resolves.toBe(
      'job1',
    );
    expect(vi.mocked(run).mock.calls[0]![1]).toMatchObject({
      body: JSON.stringify({ directories: ['x'], query: 'q' }),
    });
    const list = ok({ automations: [] });
    await fetchAutomations({ libraryId: 2, acceptsSelection: true }, list);
    expect(list).toHaveBeenCalledWith('/api/automations?libraryId=2&acceptsSelection=1');
  });
});

describe('exemplar calls', () => {
  it('fetchExemplars GETs and returns the array', async () => {
    const list = [{ fileId: 1 }];
    const fetchFn = mockFetch(200, { exemplars: list });

    await expect(fetchExemplars(3, 6, fetchFn)).resolves.toEqual(list);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/3/tags/6/exemplars');
  });

  it('setExemplar PUTs the input and returns the exemplar', async () => {
    const exemplar = { fileId: 10, polarity: 'negative' };
    const fetchFn = mockFetch(201, { exemplar });
    const input = { polarity: 'negative' as const, description: 'Too dark' };

    await expect(setExemplar(3, 6, 10, input, fetchFn)).resolves.toEqual(exemplar);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/3/tags/6/exemplars/10',
      jsonInit('PUT', input),
    );
  });

  it('removeExemplar DELETEs and resolves on 204', async () => {
    const fetchFn = noContent();

    await expect(removeExemplar(3, 6, 10, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/3/tags/6/exemplars/10', {
      method: 'DELETE',
    });
  });

  it('reorderExemplars PUTs the order', async () => {
    const fetchFn = noContent();

    await reorderExemplars(3, 6, 'positive', [2, 1], fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/3/tags/6/exemplar-order',
      jsonInit('PUT', { polarity: 'positive', fileIds: [2, 1] }),
    );
  });

  it('setExemplar surfaces the server error', async () => {
    await expect(
      setExemplar(3, 6, 10, { polarity: 'positive' }, mockFetch(404, { error: 'File not found' })),
    ).rejects.toThrow('File not found');
  });
});

describe('merge and similar image calls', () => {
  it('mergeFiles POSTs the ids and the optional cover', async () => {
    const fetchFn = mockFetch(200, { fileId: 5 });

    await expect(mergeFiles(2, [5, 6], 60, fetchFn)).resolves.toEqual({ fileId: 5 });
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/merges',
      jsonInit('POST', { fileIds: [5, 6], coverLocationId: 60 }),
    );
  });

  it('mergeFiles omits coverLocationId when it is not given', async () => {
    const fetchFn = mockFetch(200, { fileId: 5 });

    await mergeFiles(2, [5, 6], undefined, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/merges',
      jsonInit('POST', { fileIds: [5, 6] }),
    );
  });

  it('mergeFiles surfaces the server error', async () => {
    await expect(
      mergeFiles(2, [5, 6], undefined, mockFetch(404, { error: 'File not found' })),
    ).rejects.toThrow('File not found');
  });

  it('setCover PUTs the location and resolves on 204', async () => {
    const fetchFn = noContent();

    await expect(setCover(2, 6, 61, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/files/6/cover',
      jsonInit('PUT', { locationId: 61 }),
    );
  });

  it('detachLocation POSTs to the detach path and returns the new file', async () => {
    const fetchFn = mockFetch(200, { fileId: 12 });

    await expect(detachLocation(2, 61, fetchFn)).resolves.toEqual({ fileId: 12 });
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/locations/61/detach', {
      method: 'POST',
    });
  });

  it('builds the content and preview URLs of a location', () => {
    expect(locationContentUrl(61)).toBe('/api/locations/61/content');
    expect(locationPreviewUrl(61)).toBe('/api/previews/locations/61');
  });

  it('fetchSimilarCandidates GETs the candidates with limit and offset', async () => {
    const payload = { total: 1, candidates: [] };
    const fetchFn = mockFetch(200, payload);

    await expect(fetchSimilarCandidates(2, 20, 40, undefined, fetchFn)).resolves.toEqual(payload);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/similar-candidates?limit=20&offset=40');
  });

  it('fetchSimilarCandidates sends no query when limit and offset are not given', async () => {
    const fetchFn = mockFetch(200, { total: 0, candidates: [] });

    await fetchSimilarCandidates(2, undefined, undefined, undefined, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/similar-candidates');
  });

  it('fetchSimilarCandidates sends the excluded pairs', async () => {
    const fetchFn = mockFetch(200, { total: 0, candidates: [] });

    await fetchSimilarCandidates(2, 5, 0, ['1-2', '3-4'], fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/similar-candidates?limit=5&offset=0&exclude=1-2%2C3-4',
    );
  });

  it('undoMerge and unrejectCandidate POST to their paths', async () => {
    const fetchFn = mockFetch(200, { fileId: 3 });
    await expect(undoMerge(2, 'abc', fetchFn)).resolves.toEqual({ fileId: 3 });
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/similar-candidates/undo/abc', {
      method: 'POST',
    });
    const noBody = noContent();
    await unrejectCandidate(2, 3, 9, noBody);
    expect(noBody).toHaveBeenCalledWith('/api/libraries/2/similar-candidates/3/9/unreject', {
      method: 'POST',
    });
  });

  it('mergeCandidate POSTs to the pair merge path without a body when no cover is given', async () => {
    const fetchFn = mockFetch(200, { fileId: 3 });

    await expect(mergeCandidate(2, 3, 9, undefined, fetchFn)).resolves.toEqual({ fileId: 3 });
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/similar-candidates/3/9/merge', {
      method: 'POST',
    });
  });

  it('mergeCandidate sends the cover when it is given', async () => {
    const fetchFn = mockFetch(200, { fileId: 3 });

    await mergeCandidate(2, 3, 9, 90, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/libraries/2/similar-candidates/3/9/merge',
      jsonInit('POST', { coverLocationId: 90 }),
    );
  });

  it('rejectCandidate POSTs to the pair reject path and resolves on 204', async () => {
    const fetchFn = noContent();

    await expect(rejectCandidate(2, 3, 9, fetchFn)).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledWith('/api/libraries/2/similar-candidates/3/9/reject', {
      method: 'POST',
    });
  });

  it('rejectCandidate surfaces the server error', async () => {
    await expect(
      rejectCandidate(2, 3, 9, mockFetch(404, { error: 'Candidate not found' })),
    ).rejects.toThrow('Candidate not found');
  });
});
