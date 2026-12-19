import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUser, deleteUser } from './auth_operations.ts';
import {
  canSeeAutomation,
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomations,
  updateAutomation,
  type AutomationInput,
} from './automation_operations.ts';
import { ValidationError } from './errors.ts';
import { openDatabase, runMigrations, type Db } from './index.ts';
import { createJobRecord, getJobRecord } from './job_operations.ts';
import { createLibrary, deleteLibrary, getRoleByName } from './library_operations.ts';
import { migrations } from './migrations.ts';
import { createTestDb, namesFrom } from '../test/helpers.ts';
import type { AutomationVisibility } from './types.ts';

describe('automation_operations', () => {
  let db: Db;
  let userId: string;
  let libraryId: number;
  let otherLibraryId: number;

  beforeEach(() => {
    db = createTestDb();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    userId = createUser(db, 'alice', 'alice@example.com', 'hash');
    libraryId = createLibrary(db, 'Library A', '/tmp/tagpile-automation-a');
    otherLibraryId = createLibrary(db, 'Library B', '/tmp/tagpile-automation-b');
  });

  afterEach(() => {
    vi.useRealTimers();
    db.close();
  });

  const input = (overrides: Partial<AutomationInput> = {}): AutomationInput => ({
    name: 'Scan',
    jobType: 'library-scan',
    options: { full: true },
    selection: { directories: ['.'], ignorePaths: ['*.tmp'] },
    visibility: 'members',
    ...overrides,
  });

  const create = (overrides: Partial<AutomationInput> = {}) =>
    createAutomation(db, { ...input(overrides), libraryId, createdBy: userId });

  it('creates, gets, lists, updates, and deletes automations', () => {
    const zeta = create({ name: 'zeta' });
    const alpha = create({ name: ' Alpha ' });
    const other = createAutomation(db, {
      ...input({ name: 'Alpha' }),
      libraryId: otherLibraryId,
      createdBy: userId,
    });

    expect(alpha.name).toBe('Alpha');
    expect(getAutomation(db, alpha.id)).toEqual(alpha);
    expect(listAutomations(db, [])).toEqual([]);
    expect(listAutomations(db, [libraryId]).map((a) => a.name)).toEqual(['Alpha', 'zeta']);
    expect(listAutomations(db, [otherLibraryId]).map((a) => a.id)).toEqual([other.id]);
    expect(zeta.created_at).toBe('2026-01-01T00:00:00.000Z');

    vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    const updated = updateAutomation(
      db,
      alpha.id,
      input({
        name: 'Updated',
        jobType: 'json-import',
        options: { x: 2 },
        selection: null,
        visibility: 'owners',
      }),
    );
    expect(updated).toMatchObject({
      id: alpha.id,
      library_id: libraryId,
      name: 'Updated',
      job_type: 'json-import',
      options: '{"x":2}',
      selection: null,
      visibility: 'owners',
      created_by: userId,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:01.000Z',
    });

    expect(updateAutomation(db, 'missing', input())).toBeUndefined();
    expect(deleteAutomation(db, alpha.id)).toBe(true);
    expect(deleteAutomation(db, alpha.id)).toBe(false);
    expect(getAutomation(db, alpha.id)).toBeUndefined();
  });

  it('rejects a duplicate name in one library and allows it in another', () => {
    create({ name: 'Same' });
    expect(() => create({ name: 'Same' })).toThrow();
    expect(() => create({ name: ' Same ' })).toThrow();
    expect(() =>
      createAutomation(db, {
        ...input({ name: 'Same' }),
        libraryId: otherLibraryId,
        createdBy: userId,
      }),
    ).not.toThrow();
  });

  it.each(['', '   ', 'x'.repeat(101)])('rejects invalid name %j', (name) => {
    expect(() => create({ name })).toThrow(ValidationError);
    expect(() => create({ name })).toThrow('name must be 1 to 100 characters');
  });

  it('rejects a bad visibility', () => {
    expect(() => create({ visibility: 'public' as AutomationVisibility })).toThrow(ValidationError);
  });

  it('deletes automations when the library is deleted', () => {
    const automation = create();
    deleteLibrary(db, libraryId);
    expect(getAutomation(db, automation.id)).toBeUndefined();
  });

  it('keeps the automation and clears created_by when the creator is deleted', () => {
    const automation = create();
    expect(deleteUser(db, userId)).toBe(true);
    expect(getAutomation(db, automation.id)).toMatchObject({ created_by: null });
  });

  it('clears jobs.automation_id when the automation is deleted', () => {
    const automation = create();
    createJobRecord(db, {
      id: 'job-1',
      type: 'library-scan',
      userId,
      options: {},
      automationId: automation.id,
    });
    expect(getJobRecord(db, 'job-1')!.automation_id).toBe(automation.id);
    expect(deleteAutomation(db, automation.id)).toBe(true);
    expect(getJobRecord(db, 'job-1')!.automation_id).toBeNull();
  });

  const visibilityCases: [AutomationVisibility, boolean, boolean, boolean][] = [
    ['private', false, false, false],
    ['admins', false, false, false],
    ['owners', true, false, false],
    ['editors', true, true, false],
    ['members', true, true, true],
  ];

  it.each(visibilityCases)(
    'canSeeAutomation applies %s visibility',
    (visibility, ownerExpected, editorExpected, viewerExpected) => {
      const base = create({ visibility });
      const owner = getRoleByName(db, 'owner');
      const editor = getRoleByName(db, 'editor');
      const viewer = getRoleByName(db, 'viewer');

      expect(canSeeAutomation(base, { userId: 'u', isAdmin: true, role: null })).toBe(true);
      expect(canSeeAutomation(base, { userId: 'u', isAdmin: false, role: owner })).toBe(
        ownerExpected,
      );
      expect(canSeeAutomation(base, { userId: 'u', isAdmin: false, role: editor })).toBe(
        editorExpected,
      );
      expect(canSeeAutomation(base, { userId: 'u', isAdmin: false, role: viewer })).toBe(
        viewerExpected,
      );
      expect(canSeeAutomation(base, { userId: 'u', isAdmin: false, role: null })).toBe(false);
    },
  );

  it('lets the creator see a private automation, but only as a member', () => {
    const automation = create({ visibility: 'private' });
    const viewer = getRoleByName(db, 'viewer');
    expect(canSeeAutomation(automation, { userId, isAdmin: false, role: viewer })).toBe(true);
    expect(canSeeAutomation(automation, { userId, isAdmin: false, role: null })).toBe(false);
  });

  it('upgrades a database with existing jobs', () => {
    const upgradeDb = openDatabase(':memory:');
    try {
      runMigrations(upgradeDb, [migrations[0]!]);
      const now = '2025-01-01T00:00:00.000Z';
      upgradeDb
        .prepare(
          `INSERT INTO users (id, username, email, password_hash, is_admin, created_at, updated_at)
           VALUES ('u1', 'old', 'old@example.com', 'hash', 0, ?, ?)`,
        )
        .run(now, now);
      upgradeDb
        .prepare(
          `INSERT INTO libraries (library_id, name, root_path, created_at, updated_at)
           VALUES (1, 'Old library', '/tmp/tagpile-automation-upgrade', ?, ?)`,
        )
        .run(now, now);
      const insertJob = upgradeDb.prepare(
        `INSERT INTO jobs (id, type, status, user_id, created_at, updated_at)
         VALUES (?, 'library-scan', 'complete', 'u1', ?, ?)`,
      );
      insertJob.run('job-1', now, now);
      insertJob.run('job-2', now, now);

      expect(runMigrations(upgradeDb, migrations.slice(0, 2))).toEqual(['0002_automations']);
      expect(upgradeDb.prepare('SELECT id, automation_id FROM jobs ORDER BY id').all()).toEqual([
        { id: 'job-1', automation_id: null },
        { id: 'job-2', automation_id: null },
      ]);
      expect(upgradeDb.prepare('SELECT COUNT(*) AS count FROM automations').get()).toMatchObject({
        count: 0,
      });

      createAutomation(upgradeDb, {
        ...input(),
        libraryId: 1,
        createdBy: 'u1',
      });
      expect(upgradeDb.prepare('SELECT COUNT(*) AS count FROM automations').get()).toMatchObject({
        count: 1,
      });
    } finally {
      upgradeDb.close();
    }
  });
});

describe('0007_llm_job_type migration', () => {
  it('moves saved auto-tag and single-turn-llm jobs to the llm type', () => {
    const db = openDatabase(':memory:');
    try {
      const index = migrations.findIndex((m) => m.name === '0007_llm_job_type');
      runMigrations(db, migrations.slice(0, index));
      const now = '2025-01-01T00:00:00.000Z';
      db.prepare(
        `INSERT INTO libraries (library_id, name, root_path, created_at, updated_at)
         VALUES (1, 'Old library', '/tmp/tagpile-llm-upgrade', ?, ?)`,
      ).run(now, now);
      const insertAutomation = db.prepare(
        `INSERT INTO automations (id, library_id, name, job_type, options, visibility, created_at, updated_at)
         VALUES (?, 1, ?, ?, '{}', 'admins', ?, ?)`,
      );
      insertAutomation.run('a1', 'old auto-tag', 'auto-tag', now, now);
      insertAutomation.run('a2', 'single turn', 'single-turn-llm', now, now);
      insertAutomation.run('a3', 'scan', 'library-scan', now, now);
      const insertJob = db.prepare(
        `INSERT INTO jobs (id, type, status, created_at, updated_at) VALUES (?, ?, 'complete', ?, ?)`,
      );
      insertJob.run('j1', 'auto-tag', now, now);
      insertJob.run('j2', 'single-turn-llm', now, now);
      insertJob.run('j3', 'json-import', now, now);

      expect(runMigrations(db)).toEqual(namesFrom('0007_llm_job_type'));
      expect(db.prepare('SELECT id, job_type FROM automations ORDER BY id').all()).toEqual([
        { id: 'a1', job_type: 'llm' },
        { id: 'a2', job_type: 'llm' },
        { id: 'a3', job_type: 'library-scan' },
      ]);
      expect(db.prepare('SELECT id, type FROM jobs ORDER BY id').all()).toEqual([
        { id: 'j1', type: 'llm' },
        { id: 'j2', type: 'llm' },
        { id: 'j3', type: 'json-import' },
      ]);
    } finally {
      db.close();
    }
  });
});
