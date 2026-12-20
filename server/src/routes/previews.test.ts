import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { PreviewService } from '../services/previewService.ts';
import { createServices } from '../services/index.ts';
import * as libOps from '../db/library_operations.ts';
import { createApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { createTestApp, loginTestUser, seedFile, seedLocation } from '../test/helpers.ts';

type TestFile = { fileId: number; path: string; bytes: Buffer };

describe('preview routes', () => {
  const { app, db } = createTestApp();
  let alice: string; //owner of A
  let libraryA: number;
  let rootA: string;
  let rootB: string;
  let large: TestFile; //800x600 -> resized webp preview
  let small: TestFile; //100x100 -> served as the original
  let text: TestFile; //txt -> no preview
  let secret: TestFile; //in B, invisible to alice
  let fresh: TestFile; //only requested by one batch test, so it is not cached before it
  let broken: TestFile; //png extension, bytes that do not decode

  const getBinary = async (path: string, cookie = alice) =>
    request(app)
      .get(path)
      .set('Cookie', cookie)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  beforeAll(async () => {
    const a = await loginTestUser(app, db);
    const b = await loginTestUser(app, db, { username: 'bob', email: 'bob@example.com' });
    alice = a.cookie;

    rootA = mkdtempSync(join(tmpdir(), 'tagpile-previews-a-'));
    rootB = mkdtempSync(join(tmpdir(), 'tagpile-previews-b-'));
    const libA = libOps.createLibrary(db, 'A', rootA);
    const libB = libOps.createLibrary(db, 'B', rootB);
    libraryA = libA;
    libOps.addMember(db, libA, a.user.id, 'owner');
    libOps.addMember(db, libB, b.user.id, 'owner');

    const buffers = {
      'large.png': await sharp({
        create: { width: 800, height: 600, channels: 3, background: { r: 200, g: 40, b: 40 } },
      })
        .png()
        .toBuffer(),
      'small.png': await sharp({
        create: { width: 100, height: 100, channels: 3, background: { r: 40, g: 200, b: 40 } },
      })
        .png()
        .toBuffer(),
      'doc.txt': Buffer.from('plain text, not an image'),
      'secret.png': await sharp({
        create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 40, b: 200 } },
      })
        .png()
        .toBuffer(),
      'fresh.png': await sharp({
        create: { width: 32, height: 32, channels: 3, background: { r: 90, g: 90, b: 90 } },
      })
        .png()
        .toBuffer(),
      'broken.png': Buffer.from('this is not really a PNG'),
    };

    const addFile = (root: string, libraryId: number, path: string): TestFile => {
      const bytes = buffers[path as keyof typeof buffers];
      writeFileSync(join(root, path), bytes);
      const fileId = seedFile(db, {
        libraryId,
        path,
        hash: `hash-${path}`,
        size: bytes.length,
      });
      return { fileId, path, bytes };
    };

    large = addFile(rootA, libA, 'large.png');
    small = addFile(rootA, libA, 'small.png');
    text = addFile(rootA, libA, 'doc.txt');
    secret = addFile(rootB, libB, 'secret.png');
    fresh = addFile(rootA, libA, 'fresh.png');
    broken = addFile(rootA, libA, 'broken.png');
  });

  afterAll(() => {
    db.close();
    rmSync(rootA, { recursive: true, force: true });
    rmSync(rootB, { recursive: true, force: true });
  });

  describe('GET /api/previews/:id', () => {
    it('rejects a non-integer file id', async () => {
      const res = await request(app).get('/api/previews/nope').set('Cookie', alice);
      expect(res.status).toBe(400);
    });

    it('returns 404 for an unknown file', async () => {
      const res = await request(app).get('/api/previews/9999').set('Cookie', alice);
      expect(res.status).toBe(404);
    });

    it('returns 404 for a file the caller cannot see', async () => {
      const res = await request(app).get(`/api/previews/${secret.fileId}`).set('Cookie', alice);
      expect(res.status).toBe(404);
    });

    it('serves a large image as a resized webp preview', async () => {
      const res = await getBinary(`/api/previews/${large.fileId}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/webp');
      const body = res.body as Buffer;
      expect(body.equals(large.bytes)).toBe(false);
      const meta = await sharp(body).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(256);
      expect(meta.height).toBe(256);
    });

    it('shows the preview of the cover location of a file', async () => {
      const cover = seedLocation(db, small.fileId, {
        libraryId: libraryA,
        path: 'cover.png',
        hash: 'hash-cover.png',
      });
      writeFileSync(join(rootA, 'cover.png'), large.bytes);
      db.prepare('UPDATE files SET cover_location_id = ? WHERE file_id = ?').run(
        cover,
        small.fileId,
      );
      const res = await getBinary(`/api/previews/${small.fileId}`);
      expect(res.headers['content-type']).toBe('image/webp');
      db.prepare('UPDATE files SET cover_location_id = NULL WHERE file_id = ?').run(small.fileId);
      db.prepare('DELETE FROM locations WHERE location_id = ?').run(cover);
    });

    it('serves a small image unchanged, with its original content type', async () => {
      const res = await getBinary(`/api/previews/${small.fileId}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect((res.body as Buffer).equals(small.bytes)).toBe(true);
    });

    it('answers 204 for a non-image file', async () => {
      const res = await request(app).get(`/api/previews/${text.fileId}`).set('Cookie', alice);
      expect(res.status).toBe(204);
    });

    it('serves subsequent requests from the cache', async () => {
      const res = await getBinary(`/api/previews/${large.fileId}`);
      expect(res.status).toBe(200);
      const meta = await sharp(res.body as Buffer).metadata();
      expect(meta.format).toBe('webp');
    });
  });

  describe('GET /api/previews/:id/assets/:name', () => {
    it('returns 404 for a file the caller cannot see', async () => {
      const res = await request(app)
        .get(`/api/previews/${secret.fileId}/assets/strip`)
        .set('Cookie', alice);
      expect(res.status).toBe(404);
    });

    it('returns 404 for an asset that the preview does not have', async () => {
      const res = await request(app)
        .get(`/api/previews/${large.fileId}/assets/strip`)
        .set('Cookie', alice);
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/previews', () => {
    const postPreviews = (ids: number[]) =>
      request(app).post('/api/previews').set('Cookie', alice).send({ ids });

    /** Asks again while the server reports pending ids, as the client does. */
    async function pollPreviews(ids: number[]) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const res = await postPreviews(ids);
        if (res.status !== 200 || (res.body.pending as number[]).length === 0) return res;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('Previews stayed pending');
    }

    it('rejects malformed id lists', async () => {
      for (const ids of [[], 'nope', ['1'], [1.5], [-3]]) {
        const res = await request(app).post('/api/previews').set('Cookie', alice).send({ ids });
        expect(res.status).toBe(400);
      }
    });

    it('reports an uncached preview as pending and returns it when it is ready', async () => {
      const first = await postPreviews([fresh.fileId]);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ previews: [], pending: [fresh.fileId], notFound: [] });

      const done = await pollPreviews([fresh.fileId]);
      expect((done.body.previews as { fileId: number }[]).map((p) => p.fileId)).toEqual([
        fresh.fileId,
      ]);
    });

    it('omits a file whose preview cannot be generated, after it was pending', async () => {
      const first = await postPreviews([broken.fileId]);
      expect(first.body.pending).toEqual([broken.fileId]);

      const done = await pollPreviews([broken.fileId]);
      expect(done.body).toEqual({ previews: [], pending: [], notFound: [] });
    });

    it('returns previews for image files and omits files without a preview', async () => {
      const res = await pollPreviews([large.fileId, small.fileId, text.fileId]);
      expect(res.status).toBe(200);
      const previews = res.body.previews as {
        fileId: number;
        kind: string;
        mime: string;
        data: string;
        assets: Record<string, unknown>;
      }[];
      const byId = new Map(previews.map((p) => [p.fileId, p]));
      expect(byId.has(large.fileId)).toBe(true);
      expect(byId.has(small.fileId)).toBe(true);
      expect(byId.get(large.fileId)!.kind).toBe('image');
      expect(byId.get(large.fileId)!.assets).toEqual({});
      expect(byId.get(large.fileId)!.mime).toBe('image/webp');
      expect(byId.get(small.fileId)!.mime).toBe('image/png');
      expect(byId.has(text.fileId)).toBe(false);
      expect(res.body.notFound).toEqual([]);
      const smallData = Buffer.from(byId.get(small.fileId)!.data, 'base64');
      expect(smallData.equals(small.bytes)).toBe(true);
    });

    it('lists files invisible to the caller in notFound', async () => {
      const res = await pollPreviews([large.fileId, secret.fileId, 9999]);
      expect(res.status).toBe(200);
      expect(res.body.notFound).toEqual([secret.fileId, 9999]);
      const ids = (res.body.previews as { fileId: number }[]).map((p) => p.fileId);
      expect(ids).toEqual([large.fileId]);
    });
  });
});

describe('preview routes: locations and asset URLs', () => {
  const { app, db } = createTestApp();
  let alice: string;
  let root: string;
  let locationId: number;
  let hiddenLocation: number;
  let textLocation: number;
  let fileId: number;

  beforeAll(async () => {
    const a = await loginTestUser(app, db);
    const b = await loginTestUser(app, db, { username: 'bob', email: 'bob@example.com' });
    alice = a.cookie;
    root = mkdtempSync(join(tmpdir(), 'tagpile-previews-loc-'));
    const libA = libOps.createLibrary(db, 'A', join(root, 'a'));
    const libB = libOps.createLibrary(db, 'B', join(root, 'b'));
    libOps.addMember(db, libA, a.user.id, 'owner');
    libOps.addMember(db, libB, b.user.id, 'owner');
    mkdirSync(join(root, 'a'));
    mkdirSync(join(root, 'b'));
    const png = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();
    writeFileSync(join(root, 'a', 'one.png'), png);
    writeFileSync(join(root, 'b', 'two.png'), png);
    writeFileSync(join(root, 'a', 'doc.txt'), 'text');
    fileId = seedFile(db, { libraryId: libA, path: 'one.png', hash: 'abcdefghijklmnop' });
    const hiddenFile = seedFile(db, { libraryId: libB, path: 'two.png', hash: 'two' });
    const textFile = seedFile(db, { libraryId: libA, path: 'doc.txt', hash: 'doc' });
    const idOf = (id: number) =>
      (
        db.prepare('SELECT location_id FROM locations WHERE file_id = ?').get(id) as {
          location_id: number;
        }
      ).location_id;
    locationId = idOf(fileId);
    hiddenLocation = idOf(hiddenFile);
    textLocation = idOf(textFile);
  });

  afterAll(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves the thumbnail of a location', async () => {
    const res = await request(app)
      .get(`/api/previews/locations/${locationId}`)
      .set('Cookie', alice)
      .buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
  });

  it('answers 204 without a preview, and 404 for an unreadable or unknown location', async () => {
    await request(app)
      .get(`/api/previews/locations/${textLocation}`)
      .set('Cookie', alice)
      .expect(204);
    await request(app)
      .get(`/api/previews/locations/${hiddenLocation}`)
      .set('Cookie', alice)
      .expect(404);
    await request(app).get('/api/previews/locations/99999').set('Cookie', alice).expect(404);
    await request(app).get('/api/previews/locations/x').set('Cookie', alice).expect(400);
  });

  it('adds ?v=<12 characters of the content hash> to batch asset URLs', async () => {
    //A generator that makes an asset, since the real image generator makes none.
    const previewService = new PreviewService(openDatabase(':memory:'), {
      generators: [
        {
          kind: 'image',
          extensions: ['png'],
          generate: async () => ({
            thumbnail: { mime: 'image/png', data: Buffer.from('t') },
            assets: { strip: { mime: 'image/png', data: Buffer.from('s') } },
          }),
        },
      ],
    });
    const app2 = createApp({
      db,
      version: 'test',
      config: loadConfig({ JWT_SECRET: 'test-secret' }),
      services: { ...createServices(db, openDatabase(':memory:')), previewService },
    });
    const post = () =>
      request(app2)
        .post('/api/previews')
        .set('Cookie', alice)
        .send({ ids: [fileId] });
    let body: { previews: { assets: Record<string, { url: string }> }[]; pending: number[] } = (
      await post()
    ).body;
    for (let i = 0; i < 100 && body.pending.length > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      body = (await post()).body;
    }
    expect(body.previews[0]!.assets['strip']!.url).toBe(
      `/api/previews/${fileId}/assets/strip?v=abcdefghijkl`,
    );
  });
});
