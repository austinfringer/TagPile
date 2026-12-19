import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../db/index.ts';
import { addMember, createLibrary, type LibraryRoleName } from '../db/library_operations.ts';
import { createTestDb, createTestUser, type TestUser } from '../test/helpers.ts';
import { checkJobStart } from './jobPermissions.ts';

describe('checkJobStart', () => {
  let db: Db;
  let admin: TestUser;
  let user: TestUser;
  let libraryId: number;

  beforeEach(() => {
    db = createTestDb();
    admin = createTestUser(db);
    user = createTestUser(db, {
      username: 'bob',
      email: 'bob@example.com',
      isAdmin: false,
    });
    libraryId = createLibrary(db, 'library', '/data/library');
  });

  afterEach(() => {
    db.close();
  });

  const join = (role: LibraryRoleName) => addMember(db, libraryId, user.id, role);

  it('lets an admin start a non-library job type', () => {
    expect(checkJobStart(db, admin.id, 'test-job', {})).toEqual({ ok: true });
  });

  it('refuses a non-admin who starts a non-library job type', () => {
    expect(checkJobStart(db, user.id, 'test-job', {})).toEqual({
      ok: false,
      status: 403,
      error: 'Forbidden',
    });
  });

  it('returns 404 for a non-member', () => {
    expect(checkJobStart(db, user.id, 'json-import', { libraryId })).toEqual({
      ok: false,
      status: 404,
      error: 'Library not found',
    });
  });

  it('refuses a viewer who starts json-import', () => {
    join('viewer');
    expect(checkJobStart(db, user.id, 'json-import', { libraryId })).toEqual({
      ok: false,
      status: 403,
      error: 'Forbidden',
    });
  });

  it('lets an editor start json-import with createIfMissing', () => {
    join('editor');
    expect(checkJobStart(db, user.id, 'json-import', { libraryId, createIfMissing: true })).toEqual(
      { ok: true },
    );
  });

  it('refuses an editor who starts library-scan', () => {
    join('editor');
    expect(checkJobStart(db, user.id, 'library-scan', { libraryId })).toEqual({
      ok: false,
      status: 403,
      error: 'Forbidden',
    });
  });

  it('lets an owner start library-scan', () => {
    join('owner');
    expect(checkJobStart(db, user.id, 'library-scan', { libraryId })).toEqual({ ok: true });
  });

  it('passes a malformed libraryId so option parsing can reject it', () => {
    expect(checkJobStart(db, user.id, 'library-scan', { libraryId: 'bad' })).toEqual({ ok: true });
  });
});

describe('single-turn-llm permissions', () => {
  it('needs can_tag_files in the library', () => {
    const db = createTestDb();
    const user = createTestUser(db, { isAdmin: false });
    const libraryId = createLibrary(db, 'library', '/data/library');
    addMember(db, libraryId, user.id, 'viewer');
    expect(checkJobStart(db, user.id, 'single-turn-llm', { libraryId })).toMatchObject({
      ok: false,
      status: 403,
    });
    db.prepare('DELETE FROM library_members WHERE user_id = ?').run(user.id);
    addMember(db, libraryId, user.id, 'editor');
    expect(checkJobStart(db, user.id, 'single-turn-llm', { libraryId })).toEqual({ ok: true });
    db.close();
  });
});
