import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as libOps from '../db/library_operations.ts';
import { addCandidate, getGroup, isRejected, mergeFiles } from '../db/merge_operations.ts';
import { createTestApp, loginTestUser, seedFile } from '../test/helpers.ts';

describe('library merge routes', () => {
  const { app, db } = createTestApp();
  let alice: string; //owner of A
  let carol: string; //viewer of A
  let bob: string; //owner of B, not a member of A
  let libA: number;
  let libB: number;
  let f: number[];
  let fileB: number;

  const base = () => `/api/libraries/${libA}`;
  const get = (path: string, cookie = alice) =>
    request(app).get(`${base()}${path}`).set('Cookie', cookie);
  const send = (method: 'post' | 'put' | 'delete', path: string, body?: object, cookie = alice) =>
    request(app)[method](`${base()}${path}`).set('Cookie', cookie).send(body);

  beforeAll(async () => {
    const a = await loginTestUser(app, db);
    const c = await loginTestUser(app, db, { username: 'carol', email: 'carol@example.com' });
    const b = await loginTestUser(app, db, { username: 'bob', email: 'bob@example.com' });
    alice = a.cookie;
    carol = c.cookie;
    bob = b.cookie;
    libA = libOps.createLibrary(db, 'A', '/data/a');
    libB = libOps.createLibrary(db, 'B', '/data/b');
    libOps.addMember(db, libA, a.user.id, 'owner');
    libOps.addMember(db, libA, c.user.id, 'viewer');
    libOps.addMember(db, libB, b.user.id, 'owner');
  });
  afterAll(() => db.close());

  beforeEach(() => {
    db.exec('DELETE FROM similar_candidates; DELETE FROM file_merges;');
    db.exec('DELETE FROM locations; DELETE FROM files;');
    f = [];
    for (let i = 0; i < 4; i++) {
      f.push(
        seedFile(db, {
          libraryId: libA,
          path: `f${i}.png`,
          hash: `hash-${i}`,
          size: 10 + i,
          metadata: null,
        }),
      );
    }
    fileB = seedFile(db, {
      libraryId: libB,
      path: 'other.png',
      hash: 'hash-b',
      size: 5,
      metadata: null,
    });
  });

  describe('POST /merges', () => {
    it('merges files and gives the primary', async () => {
      const res = await send('post', '/merges', { fileIds: [f[0], f[1]], primaryFileId: f[1] });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ primaryFileId: f[1] });
      expect(getGroup(db, libA, f[0]!)?.primaryFileId).toBe(f[1]);
      expect(getGroup(db, libA, f[0]!)?.members).toHaveLength(2);
    });

    it('rejects bad bodies with 400', async () => {
      for (const body of [
        {},
        { fileIds: [f[0]] },
        { fileIds: [f[0], 'x'] },
        { fileIds: [f[0], 0] },
        { fileIds: Array.from({ length: 101 }, (_, i) => i + 1) },
        { fileIds: [f[0], f[1]], primaryFileId: 'x' },
      ]) {
        expect((await send('post', '/merges', body)).status).toBe(400);
      }
    });

    it('gives 400 when the primary is not in the files', async () => {
      const res = await send('post', '/merges', { fileIds: [f[0], f[1]], primaryFileId: f[2] });
      expect(res.status).toBe(400);
    });

    it('gives 404 for a file with no location in the library', async () => {
      const res = await send('post', '/merges', { fileIds: [f[0], fileB] });
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'File not found' });
      expect((await send('post', '/merges', { fileIds: [f[0], 99999] })).status).toBe(404);
    });

    it('gives 403 for a viewer and for a non-member', async () => {
      const body = { fileIds: [f[0], f[1]] };
      expect((await send('post', '/merges', body, carol)).status).toBe(403);
      expect((await send('post', '/merges', body, bob)).status).toBeGreaterThanOrEqual(403);
    });
  });

  describe('PUT and DELETE /merges/:fileId', () => {
    beforeEach(async () => {
      await send('post', '/merges', { fileIds: [f[0], f[1]], primaryFileId: f[0] });
    });

    it('changes the primary', async () => {
      const res = await send('put', `/merges/${f[1]}/primary`);
      expect(res.status).toBe(204);
      expect(getGroup(db, libA, f[0]!)?.primaryFileId).toBe(f[1]);
    });

    it('detaches a member and rejects the pair', async () => {
      const res = await send('delete', `/merges/${f[1]}`);
      expect(res.status).toBe(204);
      expect(getGroup(db, libA, f[1]!)).toBeNull();
      expect(isRejected(db, libA, f[0]!, f[1]!)).toBe(true);
    });

    it('gives 400 for a file that is not a member', async () => {
      expect((await send('put', `/merges/${f[2]}/primary`)).status).toBe(400);
      expect((await send('delete', `/merges/${f[2]}`)).status).toBe(400);
    });

    it('gives 404 for an unknown file', async () => {
      expect((await send('put', `/merges/${fileB}/primary`)).status).toBe(404);
      expect((await send('delete', '/merges/99999')).status).toBe(404);
      expect((await send('delete', '/merges/abc')).status).toBe(404);
    });

    it('gives 403 for a viewer', async () => {
      expect((await send('delete', `/merges/${f[1]}`, undefined, carol)).status).toBe(403);
      expect((await send('put', `/merges/${f[1]}/primary`, undefined, carol)).status).toBe(403);
    });
  });

  describe('GET /similar-candidates', () => {
    it('lists pending candidates with summaries, by distance', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 5);
      addCandidate(db, libA, f[3]!, f[2]!, 1);
      const res = await get('/similar-candidates');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(2);
      expect(res.body.candidates.map((c: { distance: number }) => c.distance)).toEqual([1, 5]);
      expect(res.body.candidates[0].fileA.fileId).toBe(f[2]);
      expect(res.body.candidates[0].fileB.fileId).toBe(f[3]);
    });

    it('pages and clamps the limit', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 1);
      addCandidate(db, libA, f[0]!, f[2]!, 2);
      const res = await get('/similar-candidates?limit=1&offset=1');
      expect(res.body.total).toBe(2);
      expect(res.body.candidates).toHaveLength(1);
      expect(res.body.candidates[0].distance).toBe(2);
      expect((await get('/similar-candidates?limit=9999')).status).toBe(200);
    });

    it('gives 400 for a bad limit', async () => {
      expect((await get('/similar-candidates?limit=x')).status).toBe(400);
      expect((await get('/similar-candidates?offset=-1')).status).toBe(400);
    });

    it('lets a viewer read, and blocks a non-member', async () => {
      expect((await get('/similar-candidates', carol)).status).toBe(200);
      expect((await get('/similar-candidates', bob)).status).toBeGreaterThanOrEqual(403);
    });
  });

  describe('candidate merge and reject', () => {
    it('merges a pending pair with the stored distance, in any order', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[1]}/${f[0]}/merge`);
      expect(res.status).toBe(200);
      const group = getGroup(db, libA, f[0]!)!;
      expect(res.body.primaryFileId).toBe(group.primaryFileId);
      expect(group.members.find((m) => !m.isPrimary)?.distance).toBe(3);
      expect((await get('/similar-candidates')).body.total).toBe(0);
    });

    it('makes the chosen file of the pair the primary', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`, {
        primaryFileId: f[1],
      });
      expect(res.status).toBe(200);
      expect(res.body.primaryFileId).toBe(f[1]);
      expect(getGroup(db, libA, f[0]!)!.primaryFileId).toBe(f[1]);
    });

    it('makes the chosen file the primary when it is a member of a group', async () => {
      mergeFiles(db, libA, [f[0]!, f[2]!], { primaryFileId: f[2]! });
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`, {
        primaryFileId: f[0],
      });
      expect(res.body.primaryFileId).toBe(f[0]);
      const group = getGroup(db, libA, f[1]!)!;
      expect(group.primaryFileId).toBe(f[0]);
      expect(group.members).toHaveLength(3);
    });

    it('gives 400 when the chosen primary is not one of the pair', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`, {
        primaryFileId: f[2],
      });
      expect(res.status).toBe(400);
    });

    it('gives 404 when no pending row exists', async () => {
      expect((await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`)).status).toBe(404);
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      await send('post', `/similar-candidates/${f[0]}/${f[1]}/reject`);
      expect((await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`)).status).toBe(404);
    });

    it('rejects a pair so that it leaves the list and a new run does not add it', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[1]}/${f[0]}/reject`);
      expect(res.status).toBe(204);
      expect((await get('/similar-candidates')).body.total).toBe(0);
      expect(addCandidate(db, libA, f[0]!, f[1]!, 3)).toBe(false);
      expect((await get('/similar-candidates')).body.candidates).toEqual([]);
      expect((await send('post', `/similar-candidates/${f[0]}/${f[1]}/reject`)).status).toBe(404);
    });

    it('gives 404 for a file that is not visible and 400 for bad ids', async () => {
      expect((await send('post', `/similar-candidates/${f[0]}/${fileB}/merge`)).status).toBe(404);
      expect((await send('post', `/similar-candidates/${f[0]}/99999/reject`)).status).toBe(404);
      expect((await send('post', `/similar-candidates/${f[0]}/abc/reject`)).status).toBe(400);
      expect((await send('post', `/similar-candidates/${f[0]}/${f[0]}/merge`)).status).toBe(400);
    });

    it('gives 403 for a viewer', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const path = `/similar-candidates/${f[0]}/${f[1]}`;
      expect((await send('post', `${path}/merge`, undefined, carol)).status).toBe(403);
      expect((await send('post', `${path}/reject`, undefined, carol)).status).toBe(403);
    });
  });
});
