import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createAutomation,
  getAutomation,
  type AutomationInput,
} from '../db/automation_operations.ts';
import { openDatabase } from '../db/index.ts';
import { addMember, createLibrary, type LibraryRoleName } from '../db/library_operations.ts';
import type { AutomationVisibility } from '../db/types.ts';
import { parseSelection, type SelectionSupport } from '../JobModules/selection.ts';
import { JobManager, type JobCallbacks, type JobModule } from '../services/jobManager.ts';
import { PreviewService } from '../services/previewService.ts';
import { createLlmClient } from '../services/llmClient.ts';
import { createTestApp, createTestDb, loginTestUser, type TestUser } from '../test/helpers.ts';
import type { AutomationSummary } from './automations.ts';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function selectionModule(name: string, support: SelectionSupport): JobModule<unknown> {
  return {
    name,
    selection: support,
    parseOptions(raw) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new Error('options must be an object');
      }
      const record = raw as Record<string, unknown>;
      if (record.bad === true) throw new Error('bad options');
      if (typeof record.libraryId !== 'number' || !Number.isInteger(record.libraryId)) {
        throw new Error('libraryId must be an integer');
      }
      return { ...record, selection: parseSelection(record, support, name) };
    },
    createJob(_options, _db, callbacks: JobCallbacks) {
      let complete = false;
      return {
        execute() {
          if (!complete) {
            complete = true;
            callbacks.jobComplete();
          }
        },
        status: () => ({ state: complete ? ('complete' as const) : ('running' as const) }),
      };
    },
  };
}

describe('automation routes', () => {
  const db = createTestDb();
  const jobManager = new JobManager(db);
  jobManager.registerModule(
    selectionModule('json-import', { directories: true, files: true, source: 'database' }),
  );
  jobManager.registerModule(
    selectionModule('library-scan', { directories: true, files: false, source: 'disk' }),
  );
  const { app } = createTestApp(db, {
    jobManager,
    previewService: new PreviewService(openDatabase(':memory:')),
    llmClient: createLlmClient(),
  });

  let admin: TestUser;
  let adminCookie: string;
  let bob: TestUser;
  let bobCookie: string;
  let libraryId: number;
  let otherLibraryId: number;

  beforeAll(async () => {
    ({ user: admin, cookie: adminCookie } = await loginTestUser(app, db));
    ({ user: bob, cookie: bobCookie } = await loginTestUser(app, db, {
      username: 'bob',
      email: 'bob@example.com',
      isAdmin: false,
    }));
    libraryId = createLibrary(db, 'automation-library', '/data/automation-library');
    otherLibraryId = createLibrary(db, 'automation-other', '/data/automation-other');
    addMember(db, libraryId, admin.id, 'owner');
  });

  beforeEach(() => {
    jobManager.clearJobs();
    db.prepare('DELETE FROM automations').run();
    db.prepare('DELETE FROM library_members WHERE library_id = ? AND user_id = ?').run(
      libraryId,
      bob.id,
    );
  });

  afterAll(async () => {
    jobManager.clearJobs();
    await tick();
    db.close();
  });

  const validBody = (overrides: Record<string, unknown> = {}) => ({
    libraryId,
    name: 'Import',
    jobType: 'json-import',
    options: { mode: 'test' },
    selection: { directories: ['.'], ignorePaths: ['*.tmp'] },
    visibility: 'members',
    ...overrides,
  });

  const postAutomation = (body: object, cookie = adminCookie) =>
    request(app).post('/api/automations').set('Cookie', cookie).send(body);

  const createViaApi = async (overrides: Record<string, unknown> = {}) => {
    const res = await postAutomation(validBody(overrides));
    expect(res.status).toBe(201);
    return res.body.automation as AutomationSummary;
  };

  const setBobRole = (role: LibraryRoleName | null) => {
    db.prepare('DELETE FROM library_members WHERE library_id = ? AND user_id = ?').run(
      libraryId,
      bob.id,
    );
    if (role) addMember(db, libraryId, bob.id, role);
  };

  const createDirect = (
    overrides: Partial<AutomationInput> & { libraryId?: number; createdBy?: string } = {},
  ) => {
    const { libraryId: targetLibrary = libraryId, createdBy = admin.id, ...input } = overrides;
    return createAutomation(db, {
      name: 'Direct',
      jobType: 'json-import',
      options: { mode: 'test' },
      selection: { directories: ['.'], ignorePaths: [] },
      visibility: 'members',
      ...input,
      libraryId: targetLibrary,
      createdBy,
    });
  };

  const runAutomation = (id: string, body?: object, cookie = adminCookie) => {
    const req = request(app).post(`/api/automations/${id}/run`).set('Cookie', cookie);
    return body === undefined ? req : req.send(body);
  };

  const jobSummary = async (id: string) => {
    const res = await request(app).get(`/api/jobs/${id}`).set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    return res.body.job;
  };

  describe('POST /api/automations', () => {
    it('creates an automation for an admin who is a library member', async () => {
      const res = await postAutomation(validBody());

      expect(res.status).toBe(201);
      expect(res.body.automation).toMatchObject({
        libraryId,
        name: 'Import',
        jobType: 'json-import',
        options: { mode: 'test' },
        selection: { directories: ['.'], ignorePaths: ['*.tmp'] },
        visibility: 'members',
        createdBy: admin.id,
        acceptsFiles: true,
        acceptsDirectories: true,
        acceptsQuery: true,
        canEdit: true,
      });
      const record = getAutomation(db, res.body.automation.id)!;
      expect(JSON.parse(record.options)).toEqual({ mode: 'test' });
    });

    it('rejects a non-admin', async () => {
      const res = await postAutomation(validBody(), bobCookie);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden' });
    });

    it('returns 404 for an admin who is not a member of the library', async () => {
      const res = await postAutomation(validBody({ libraryId: otherLibraryId }));
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Library not found' });
    });

    it('rejects a bad visibility', async () => {
      const res = await postAutomation(validBody({ visibility: 'public' }));
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/^visibility must be one of /);
    });

    it('rejects an unknown job type', async () => {
      const res = await postAutomation(validBody({ jobType: 'missing' }));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Unknown job type' });
    });

    it('rejects bad options', async () => {
      const res = await postAutomation(validBody({ options: { bad: true } }));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'bad options' });
    });

    it('rejects a saved selection with file ids', async () => {
      const res = await postAutomation(
        validBody({ selection: { directories: ['.'], fileIds: [1], ignorePaths: [] } }),
      );
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'a saved selection cannot hold files' });
    });

    it('rejects a duplicate name in the same library', async () => {
      await createViaApi({ name: 'Duplicate' });
      const res = await postAutomation(validBody({ name: ' Duplicate ' }));
      expect(res.status).toBe(409);
    });

    it('does not store reserved keys in options', async () => {
      const res = await postAutomation(
        validBody({
          options: {
            mode: 'test',
            libraryId: 999,
            selection: { directories: ['elsewhere'] },
            subpath: 'elsewhere',
            ignorePaths: ['*.secret'],
          },
        }),
      );

      expect(res.status).toBe(201);
      expect(res.body.automation.options).toEqual({ mode: 'test' });
      const record = getAutomation(db, res.body.automation.id)!;
      expect(JSON.parse(record.options)).toEqual({ mode: 'test' });
    });

    it('stores an empty saved selection as null', async () => {
      const res = await postAutomation(
        validBody({ selection: { directories: [], ignorePaths: [] } }),
      );

      expect(res.status).toBe(201);
      expect(res.body.automation.selection).toBeNull();
      expect(getAutomation(db, res.body.automation.id)!.selection).toBeNull();
    });
  });

  describe('GET /api/automations', () => {
    it('applies the visibility rules to owners, editors, viewers, and non-members', async () => {
      const visibilities: AutomationVisibility[] = [
        'private',
        'admins',
        'owners',
        'editors',
        'members',
      ];
      for (const visibility of visibilities) {
        await createViaApi({ name: visibility, visibility });
      }

      const cases: [LibraryRoleName | null, string[]][] = [
        ['owner', ['owners', 'editors', 'members']],
        ['editor', ['editors', 'members']],
        ['viewer', ['members']],
        [null, []],
      ];
      for (const [role, expected] of cases) {
        setBobRole(role);
        const res = await request(app).get('/api/automations').set('Cookie', bobCookie);
        expect(res.status).toBe(200);
        expect(res.body.automations.map((a: AutomationSummary) => a.name).sort()).toEqual(
          expected.sort(),
        );
        expect(res.body.automations.every((a: AutomationSummary) => a.canEdit === false)).toBe(
          true,
        );
      }

      const adminList = await request(app).get('/api/automations').set('Cookie', adminCookie);
      expect(adminList.body.automations.map((a: AutomationSummary) => a.name).sort()).toEqual(
        [...visibilities].sort(),
      );
      expect(adminList.body.automations.every((a: AutomationSummary) => a.canEdit)).toBe(true);
    });

    it('returns an empty list for a library the caller is not in', async () => {
      setBobRole('owner');
      await createViaApi();
      const res = await request(app)
        .get(`/api/automations?libraryId=${otherLibraryId}`)
        .set('Cookie', bobCookie);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ automations: [] });
    });

    it('rejects a malformed libraryId query', async () => {
      const res = await request(app)
        .get('/api/automations?libraryId=bad')
        .set('Cookie', adminCookie);
      expect(res.status).toBe(400);
    });

    it('filters automations that accept file selections', async () => {
      await createViaApi({ name: 'Import files', jobType: 'json-import' });
      await createViaApi({ name: 'Scan library', jobType: 'library-scan' });

      const all = await request(app).get('/api/automations').set('Cookie', adminCookie);
      expect(all.body.automations.map((a: AutomationSummary) => a.name).sort()).toEqual([
        'Import files',
        'Scan library',
      ]);

      const filesOnly = await request(app)
        .get('/api/automations?acceptsFiles=1')
        .set('Cookie', adminCookie);
      expect(filesOnly.body.automations.map((a: AutomationSummary) => a.name)).toEqual([
        'Import files',
      ]);

      const anySelection = await request(app)
        .get('/api/automations?acceptsSelection=1')
        .set('Cookie', adminCookie);
      const summaries = anySelection.body.automations as AutomationSummary[];
      expect(summaries.map((a) => [a.name, a.acceptsQuery]).sort()).toEqual([
        ['Import files', true],
        ['Scan library', false],
      ]);
    });
  });

  describe('GET, PUT, and DELETE /api/automations/:id', () => {
    it('gets a visible automation and returns 404 for an invisible one', async () => {
      const automation = await createViaApi();
      setBobRole('viewer');
      const visible = await request(app)
        .get(`/api/automations/${automation.id}`)
        .set('Cookie', bobCookie);
      expect(visible.status).toBe(200);
      expect(visible.body.automation).toMatchObject({ id: automation.id, canEdit: false });

      const hidden = createDirect({ libraryId: otherLibraryId, name: 'Hidden' });
      const invisible = await request(app)
        .get(`/api/automations/${hidden.id}`)
        .set('Cookie', adminCookie);
      expect(invisible.status).toBe(404);
      expect(invisible.body).toEqual({ error: 'Automation not found' });
    });

    it('updates an automation', async () => {
      const automation = await createViaApi();
      const res = await request(app)
        .put(`/api/automations/${automation.id}`)
        .set('Cookie', adminCookie)
        .send(
          validBody({
            name: 'Updated',
            options: { mode: 'updated' },
            selection: { directories: ['sub'], ignorePaths: ['*.log'] },
            visibility: 'owners',
          }),
        );

      expect(res.status).toBe(200);
      expect(res.body.automation).toMatchObject({
        id: automation.id,
        name: 'Updated',
        options: { mode: 'updated' },
        selection: { directories: ['sub'], ignorePaths: ['*.log'] },
        visibility: 'owners',
      });
      expect(getAutomation(db, automation.id)).toMatchObject({ name: 'Updated' });
    });

    it('rejects PUT and DELETE for a non-admin', async () => {
      const automation = await createViaApi();
      setBobRole('owner');

      const put = await request(app)
        .put(`/api/automations/${automation.id}`)
        .set('Cookie', bobCookie)
        .send(validBody({ name: 'Not allowed' }));
      expect(put.status).toBe(403);
      const del = await request(app)
        .delete(`/api/automations/${automation.id}`)
        .set('Cookie', bobCookie);
      expect(del.status).toBe(403);
    });

    it('returns 404 on PUT and DELETE for an invisible automation', async () => {
      const hidden = createDirect({ libraryId: otherLibraryId, name: 'Hidden' });

      const put = await request(app)
        .put(`/api/automations/${hidden.id}`)
        .set('Cookie', adminCookie)
        .send(validBody({ name: 'Not visible' }));
      expect(put.status).toBe(404);
      const del = await request(app)
        .delete(`/api/automations/${hidden.id}`)
        .set('Cookie', adminCookie);
      expect(del.status).toBe(404);
    });

    it('rejects a libraryId change', async () => {
      const automation = await createViaApi();
      const res = await request(app)
        .put(`/api/automations/${automation.id}`)
        .set('Cookie', adminCookie)
        .send(validBody({ libraryId: otherLibraryId }));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'libraryId cannot change' });
    });

    it('deletes an automation', async () => {
      const automation = await createViaApi();
      const res = await request(app)
        .delete(`/api/automations/${automation.id}`)
        .set('Cookie', adminCookie);
      expect(res.status).toBe(204);
      expect(getAutomation(db, automation.id)).toBeUndefined();
    });
  });

  describe('POST /api/automations/:id/run', () => {
    it('runs with the saved selection', async () => {
      const automation = await createViaApi({
        selection: { directories: ['sub'], ignorePaths: ['*.tmp'] },
      });

      const res = await runAutomation(automation.id);
      expect(res.status).toBe(201);
      const job = await jobSummary(res.body.id);
      expect(job.options.selection).toEqual({
        directories: ['sub'],
        fileIds: [],
        ignorePaths: ['*.tmp'],
        query: null,
      });
    });

    it('runs on explicit file ids and keeps the saved ignore list', async () => {
      const automation = await createViaApi({
        selection: { directories: ['sub'], ignorePaths: ['*.tmp'] },
      });

      const res = await runAutomation(automation.id, { fileIds: [42] });
      expect(res.status).toBe(201);
      const job = await jobSummary(res.body.id);
      expect(job.options.selection).toEqual({
        directories: [],
        fileIds: [42],
        ignorePaths: ['*.tmp'],
        query: null,
      });
    });

    it('passes the query of the run to the job', async () => {
      const automation = await createViaApi();
      const res = await runAutomation(automation.id, { directories: ['sub'], query: ' cat ' });
      expect(res.status).toBe(201);
      const job = await jobSummary(res.body.id);
      expect(job.options.selection).toEqual({
        directories: ['sub'],
        fileIds: [],
        ignorePaths: ['*.tmp'],
        query: 'cat',
      });
    });

    it('rejects a query for a job that reads the disk', async () => {
      const automation = await createViaApi({ name: 'Scan', jobType: 'library-scan' });
      const res = await runAutomation(automation.id, { directories: ['sub'], query: 'cat' });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('does not support a query');
    });

    it('requires a selection when the automation has no default', async () => {
      const noSelection = await createViaApi({ name: 'No selection', selection: undefined });
      expect((await runAutomation(noSelection.id)).status).toBe(400);

      const ignoreOnly = await createViaApi({
        name: 'Ignore only',
        selection: { directories: [], ignorePaths: ['*.tmp'] },
      });
      const missing = await runAutomation(ignoreOnly.id);
      expect(missing.status).toBe(400);
      expect(missing.body).toEqual({ error: 'This automation needs a selection' });

      const run = await runAutomation(ignoreOnly.id, { fileIds: [7] });
      expect(run.status).toBe(201);
      const job = await jobSummary(run.body.id);
      expect(job.options.selection).toEqual({
        directories: [],
        fileIds: [7],
        ignorePaths: ['*.tmp'],
        query: null,
      });
    });

    it('refuses a viewer who runs a members json-import automation', async () => {
      const automation = await createViaApi({ visibility: 'members' });
      setBobRole('viewer');

      const res = await runAutomation(automation.id, { fileIds: [1] }, bobCookie);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden' });
    });

    it('links the job to the automation and clears the link when it is deleted', async () => {
      const automation = await createViaApi({ name: 'Linked import' });
      const run = await runAutomation(automation.id);
      expect(run.status).toBe(201);

      const linked = await jobSummary(run.body.id);
      expect(linked.automationId).toBe(automation.id);
      expect(linked.automationName).toBe('Linked import');

      await request(app)
        .delete(`/api/automations/${automation.id}`)
        .set('Cookie', adminCookie)
        .expect(204);
      const unlinked = await jobSummary(run.body.id);
      expect(unlinked.automationId).toBeNull();
      expect(unlinked.automationName).toBeNull();
    });
  });
});
