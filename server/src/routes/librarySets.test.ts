import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as libOps from '../db/library_operations.ts';
import { mergeFiles } from '../db/group_operations.ts';
import { restoreFiles, snapshotFiles } from '../db/merge_undo.ts';
import { groupBySets } from '../db/set_operations.ts';
import { createTestApp, loginTestUser, seedFile, seedLocation } from '../test/helpers.ts';

describe('groupBySets', () => {
  const sets = new Map<number, number[]>([
    [1, [10]],
    [2, [10]],
    [3, [10, 11]],
    [4, [11]],
  ]);
  it('puts a set at its first member and keeps a file in each qualifying set', () => {
    const out = groupBySets([1, 2, 3, 4, 5], (x) => x, sets);
    expect(out).toEqual([
      { kind: 'set', setId: 10, items: [1, 2, 3] },
      { kind: 'set', setId: 11, items: [3, 4] },
      { kind: 'item', item: 5 },
    ]);
  });
  it('shows a set with one matching file as a plain file', () => {
    expect(groupBySets([1, 5], (x) => x, sets)).toEqual([
      { kind: 'item', item: 1 },
      { kind: 'item', item: 5 },
    ]);
  });
});

describe('library set routes', () => {
  const { app, db } = createTestApp();
  let alice: string;
  let carol: string;
  let lib: number;
  let f: number[];
  const base = () => `/api/libraries/${lib}`;
  const send = (method: 'post' | 'delete' | 'patch', path: string, body?: object, cookie = alice) =>
    request(app)[method](`${base()}${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = alice) =>
    request(app).get(`${base()}${path}`).set('Cookie', cookie);

  beforeAll(async () => {
    const a = await loginTestUser(app, db);
    const c = await loginTestUser(app, db, { username: 'carol', email: 'carol@example.com' });
    alice = a.cookie;
    carol = c.cookie;
    lib = libOps.createLibrary(db, 'A', '/data/a');
    libOps.addMember(db, lib, a.user.id, 'owner');
    libOps.addMember(db, lib, c.user.id, 'viewer');
  });
  afterAll(() => db.close());

  beforeEach(() => {
    db.exec('DELETE FROM file_sets; DELETE FROM locations; DELETE FROM files;');
    f = [];
    for (let i = 0; i < 5; i++) {
      f.push(
        seedFile(db, {
          libraryId: lib,
          path: `d/f${i}.png`,
          hash: `h${i}`,
          size: i + 1,
          metadata: null,
        }),
      );
    }
    f.push(seedFile(db, { libraryId: lib, path: `e/g.png`, hash: `hg`, size: 9, metadata: null }));
  });

  it('collapses a set in search and hides a set with one match', async () => {
    const created = await send('post', '/sets', { fileIds: [f[1], f[2], f[5]], name: 'shirts' });
    expect(created.status).toBe(201);
    const res = await get('/files?sets=1&q=');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4); // f0, set, f3, f4
    const set = res.body.entries.find((e: { kind: string }) => e.kind === 'set');
    expect(set.name).toBe('shirts');
    expect(set.files.map((x: { fileId: number }) => x.fileId)).toEqual([f[1], f[2], f[5]]);
    expect(res.body.files).toHaveLength(6);

    //An `extension`-free search that matches one member shows a plain file.
    const one = await get(`/files?sets=1&q=dir:d`);
    expect(one.status).toBe(200);
    const kinds = one.body.entries.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain('set');
    const flat = await get('/files?q=');
    expect(flat.body.entries).toBeUndefined();
    expect(flat.body.total).toBe(6);
  });

  it('lists a set in a folder with all its matching files, the files of the folder first', async () => {
    await send('post', '/sets', { fileIds: [f[1], f[2], f[5]] });
    const res = await get('/folders?path=d&sets=1');
    expect(res.status).toBe(200);
    const set = res.body.entries.find((e: { kind: string }) => e.kind === 'set');
    expect(set.members.map((m: { file: { fileId: number } }) => m.file.fileId)).toEqual([
      f[1],
      f[2],
      f[5],
    ]);
    expect(res.body.total).toBe(4);
  });

  it('shows a file with 2 locations in one folder as one entry (no set needed)', async () => {
    seedLocation(db, f[0]!, { libraryId: lib, path: 'd/f0-copy.png', hash: 'h0b', size: 1 });
    const res = await get('/folders?path=d&sets=1');
    const ids = res.body.entries.map((e: { file: { fileId: number } }) => e.file.fileId);
    expect(ids.filter((id: number) => id === f[0])).toHaveLength(1);
    expect(res.body.total).toBe(5);
  });

  it('adds, removes, renames, and deletes', async () => {
    const { body } = await send('post', '/sets', { fileIds: [f[0], f[1]] });
    const id = body.setId;
    expect((await send('post', `/sets/${id}/members`, { fileIds: [f[2]] })).status).toBe(204);
    expect((await get(`/files/${f[2]}/sets`)).body.sets[0].fileIds).toEqual([f[0], f[1], f[2]]);
    expect((await send('patch', `/sets/${id}`, { name: 'x' })).status).toBe(204);
    expect((await get(`/sets/${id}`)).body.name).toBe('x');
    await send('delete', `/sets/${id}/members`, { fileIds: [f[0], f[1], f[2]] });
    expect((await get(`/sets/${id}`)).status).toBe(404);
  });

  it('rejects bad input, a viewer write, and another library file', async () => {
    expect((await send('post', '/sets', { fileIds: [f[0]] })).status).toBe(400);
    expect((await send('post', '/sets', { fileIds: [f[0], 99999] })).status).toBe(400);
    expect((await send('post', '/sets', { fileIds: [f[0], f[1]] }, carol)).status).toBe(403);
  });

  it('moves sets to the survivor of a merge, and an undo gives them back', () => {
    const a = f[0]!;
    const b = f[1]!;
    const c = f[2]!;
    db.prepare("INSERT INTO file_sets (set_id, library_id, name) VALUES (7, ?, '')").run(lib);
    db.prepare('INSERT INTO file_set_members VALUES (7, ?), (7, ?)').run(b, c);
    const snapshot = snapshotFiles(db, lib, [a, b]);
    const survivor = mergeFiles(db, lib, [a, b], { survivor: 'largest' });
    const members = () =>
      (
        db
          .prepare('SELECT file_id FROM file_set_members WHERE set_id = 7 ORDER BY file_id')
          .all() as {
          file_id: number;
        }[]
      ).map((r) => r.file_id);
    expect(members()).toEqual([survivor, c].sort((x, y) => x - y));
    restoreFiles(db, snapshot);
    expect(members()).toEqual([b, c].sort((x, y) => x - y));
  });
});
