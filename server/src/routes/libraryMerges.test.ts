import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as libOps from '../db/library_operations.ts';
import { addCandidate, mergeFiles } from '../db/group_operations.ts';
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
    db.exec('DELETE FROM similar_candidates;');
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

  const fileOf = (locationId: number) =>
    (
      db.prepare('SELECT file_id FROM locations WHERE location_id = ?').get(locationId) as {
        file_id: number;
      }
    ).file_id;
  const locationsOf = (fileId: number) =>
    (
      db
        .prepare('SELECT location_id FROM locations WHERE file_id = ? ORDER BY path')
        .all(fileId) as {
        location_id: number;
      }[]
    ).map((r) => r.location_id);

  describe('POST /merges', () => {
    it('merges files into one and gives its id', async () => {
      const res = await send('post', '/merges', { fileIds: [f[0], f[1], f[2]] });
      expect(res.status).toBe(200);
      const survivor = res.body.fileId as number;
      expect([f[0], f[1], f[2]]).toContain(survivor);
      expect(locationsOf(survivor)).toHaveLength(3);
    });

    it('uses the cover location from the body', async () => {
      const cover = locationsOf(f[1]!)[0]!;
      const res = await send('post', '/merges', { fileIds: [f[0], f[1]], coverLocationId: cover });
      expect(res.status).toBe(200);
      const detail = await get(`/files/${res.body.fileId}`);
      expect(detail.body.file.coverLocationId).toBe(cover);
    });

    it('rejects bad bodies with 400', async () => {
      for (const body of [
        {},
        { fileIds: [f[0]] },
        { fileIds: [f[0], 'x'] },
        { fileIds: [f[0], 0] },
        { fileIds: [f[0], f[0]] },
        { fileIds: Array.from({ length: 51 }, (_, i) => i + 1) },
        { fileIds: [f[0], f[1]], coverLocationId: 'x' },
      ]) {
        expect((await send('post', '/merges', body)).status).toBe(400);
      }
    });

    it('gives 400 for a cover that is not a location of the files', async () => {
      const other = locationsOf(f[2]!)[0];
      const res = await send('post', '/merges', { fileIds: [f[0], f[1]], coverLocationId: other });
      expect(res.status).toBe(400);
    });

    it('gives 404 for a file of another library or an unknown file', async () => {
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

  describe('undo', () => {
    const statusOf = (a: number, b: number) =>
      (
        db
          .prepare('SELECT status FROM similar_candidates WHERE file_a = ? AND file_b = ?')
          .get(Math.min(a, b), Math.max(a, b)) as { status: string } | undefined
      )?.status;

    it('undoes a pair merge: the file, its location, and the candidates come back', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 2);
      addCandidate(db, libA, f[1]!, f[2]!, 3);
      const cover = locationsOf(f[0]!)[0]!;
      const merged = await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`, {
        coverLocationId: cover,
      });
      expect(merged.status).toBe(200);
      expect(typeof merged.body.undoId).toBe('string');
      expect(statusOf(f[0]!, f[2]!)).toBe('pending');
      expect(statusOf(f[0]!, f[1]!)).toBeUndefined();

      const undone = await send('post', `/similar-candidates/undo/${merged.body.undoId}`);
      expect(undone.status).toBe(200);
      expect(undone.body.fileId).toBe(f[0]);
      expect(fileOf(locationsOf(f[1]!)[0]!)).toBe(f[1]);
      expect(statusOf(f[0]!, f[1]!)).toBe('pending');
      expect(statusOf(f[1]!, f[2]!)).toBe('pending');
      expect(statusOf(f[0]!, f[2]!)).toBeUndefined();
      //The snapshot is used once.
      expect((await send('post', `/similar-candidates/undo/${merged.body.undoId}`)).status).toBe(
        404,
      );
    });

    it('gives 404 for an unknown undo id and 403 for a viewer', async () => {
      expect((await send('post', '/similar-candidates/undo/nope')).status).toBe(404);
      expect((await send('post', '/similar-candidates/undo/nope', undefined, carol)).status).toBe(
        403,
      );
    });

    it('sets a rejected pair back to pending', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 2);
      await send('post', `/similar-candidates/${f[0]}/${f[1]}/reject`);
      expect(statusOf(f[0]!, f[1]!)).toBe('rejected');
      expect((await send('post', `/similar-candidates/${f[1]}/${f[0]}/unreject`)).status).toBe(204);
      expect(statusOf(f[0]!, f[1]!)).toBe('pending');
      expect((await send('post', `/similar-candidates/${f[0]}/${f[1]}/unreject`)).status).toBe(404);
    });
  });

  describe('removed routes', () => {
    it('answers 404', async () => {
      expect((await send('put', `/merges/${f[0]}/primary`)).status).toBe(404);
      expect((await send('delete', `/merges/${f[0]}`)).status).toBe(404);
    });
  });

  describe('POST /locations/:locationId/detach', () => {
    it('moves the cluster of the location to a new file', async () => {
      const survivor = mergeFiles(db, libA, [f[0]!, f[1]!]);
      const [l0, l1] = locationsOf(survivor) as [number, number];
      const res = await send('post', `/locations/${l1}/detach`);
      expect(res.status).toBe(200);
      expect(res.body.fileId).not.toBe(survivor);
      expect(fileOf(l1)).toBe(res.body.fileId);
      expect(fileOf(l0)).toBe(survivor);
    });

    it('gives 400 for the only version of a file', async () => {
      const res = await send('post', `/locations/${locationsOf(f[0]!)[0]}/detach`);
      expect(res.status).toBe(400);
    });

    it('gives 404 for an unknown location and for a location of another library', async () => {
      expect((await send('post', '/locations/99999/detach')).status).toBe(404);
      expect((await send('post', '/locations/abc/detach')).status).toBe(404);
      const other = locationsOf(fileB)[0];
      expect((await send('post', `/locations/${other}/detach`)).status).toBe(404);
    });

    it('gives 403 for a viewer', async () => {
      const res = await send(
        'post',
        `/locations/${locationsOf(f[0]!)[0]}/detach`,
        undefined,
        carol,
      );
      expect(res.status).toBe(403);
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
    it('merges a pending pair, in any order', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[1]}/${f[0]}/merge`);
      expect(res.status).toBe(200);
      expect(locationsOf(res.body.fileId)).toHaveLength(2);
      expect((await get('/similar-candidates')).body.total).toBe(0);
    });

    it('uses the chosen cover location', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const cover = locationsOf(f[1]!)[0];
      const res = await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`, {
        coverLocationId: cover,
      });
      expect(res.status).toBe(200);
      expect((await get(`/files/${res.body.fileId}`)).body.file.coverLocationId).toBe(cover);
    });

    it('gives 400 when the cover is not a location of the pair', async () => {
      addCandidate(db, libA, f[0]!, f[1]!, 3);
      const res = await send('post', `/similar-candidates/${f[0]}/${f[1]}/merge`, {
        coverLocationId: locationsOf(f[2]!)[0],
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
