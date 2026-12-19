import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDatabase } from '../db/index.ts';
import { getLlmSettings } from '../db/settings_operations.ts';
import { createServices } from '../services/index.ts';
import { createTestApp, createTestDb, loginTestUser, type TestUser } from '../test/helpers.ts';

describe('settings routes', () => {
  const db = createTestDb();
  let handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () =>
    new Response('{}');
  const calls: { url: string; init?: RequestInit }[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  }) as typeof fetch;
  const services = createServices(db, openDatabase(':memory:'), { fetch: fakeFetch });
  const { app } = createTestApp(db, services);
  let adminCookie: string;
  let userCookie: string;
  let admin: TestUser;

  beforeAll(async () => {
    ({ cookie: adminCookie, user: admin } = await loginTestUser(app, db));
    ({ cookie: userCookie } = await loginTestUser(app, db, {
      username: 'bob',
      email: 'bob@example.com',
      isAdmin: false,
    }));
  });
  afterEach(() => {
    calls.length = 0;
  });

  const put = (body: unknown, cookie = adminCookie) =>
    request(app)
      .put('/api/settings/llm')
      .set('Cookie', cookie)
      .send(body as object);

  it('refuses a non-admin on every route', async () => {
    expect((await request(app).get('/api/settings/llm').set('Cookie', userCookie)).status).toBe(
      403,
    );
    expect((await put({ baseUrl: '', model: '' }, userCookie)).status).toBe(403);
    expect(
      (await request(app).post('/api/settings/llm/test').set('Cookie', userCookie)).status,
    ).toBe(403);
    expect(admin.isAdmin).toBe(true);
  });

  it('returns defaults before any save', async () => {
    const res = await request(app).get('/api/settings/llm').set('Cookie', adminCookie);
    expect(res.body.settings).toEqual({
      baseUrl: '',
      model: '',
      hasApiKey: false,
      timeoutSeconds: 120,
      maxConcurrentRequests: 1,
      decisionBaseUrl: 'https://openrouter.ai/api/v1',
      decisionModel: 'typesafe/jev-1.16',
      applyThreshold: 0.8,
      uncertainThreshold: 0.5,
    });
  });

  it('keeps, sets, and clears the key and never returns it', async () => {
    let res = await put({ baseUrl: 'http://localhost:8080/v1/', model: 'gemma', apiKey: 'secret' });
    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual({
      baseUrl: 'http://localhost:8080/v1',
      model: 'gemma',
      hasApiKey: true,
      timeoutSeconds: 120,
      maxConcurrentRequests: 1,
      decisionBaseUrl: 'https://openrouter.ai/api/v1',
      decisionModel: 'typesafe/jev-1.16',
      applyThreshold: 0.8,
      uncertainThreshold: 0.5,
    });
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect(getLlmSettings(db).apiKey).toBe('secret');

    res = await put({ baseUrl: 'http://localhost:8080/v1', model: 'gemma2', timeoutSeconds: 30 });
    expect(res.body.settings.hasApiKey).toBe(true);
    expect(getLlmSettings(db).apiKey).toBe('secret');

    const got = await request(app).get('/api/settings/llm').set('Cookie', adminCookie);
    expect(JSON.stringify(got.body)).not.toContain('secret');
    expect(got.body.settings.timeoutSeconds).toBe(30);
    expect(got.body.settings.maxConcurrentRequests).toBe(1);

    res = await put({ baseUrl: 'http://localhost:8080/v1', model: 'gemma2', apiKey: '' });
    expect(res.body.settings.hasApiKey).toBe(false);
    expect(getLlmSettings(db).apiKey).toBe('');
  });

  it('validates the URL, the model, and the timeout', async () => {
    expect((await put({ baseUrl: 'ftp://x/v1', model: 'm' })).status).toBe(400);
    expect((await put({ baseUrl: 'not a url', model: 'm' })).status).toBe(400);
    expect((await put({ baseUrl: 'http://x/v1', model: 5 })).status).toBe(400);
    expect((await put({ baseUrl: 'http://x/v1', model: 'm', timeoutSeconds: 0 })).status).toBe(400);
    expect((await put({ baseUrl: 'http://x/v1', model: 'm', timeoutSeconds: 601 })).status).toBe(
      400,
    );
    expect((await put({ baseUrl: 'http://x/v1', model: 'm', apiKey: 3 })).status).toBe(400);
  });

  it('saves and validates the request limit', async () => {
    const base = { baseUrl: 'http://x/v1', model: 'm' };
    const res = await put({ ...base, maxConcurrentRequests: 50 });
    expect(res.status).toBe(200);
    expect(res.body.settings.maxConcurrentRequests).toBe(50);
    expect(getLlmSettings(db).maxConcurrentRequests).toBe(50);
    expect((await put({ ...base, maxConcurrentRequests: 0 })).status).toBe(400);
    expect((await put({ ...base, maxConcurrentRequests: 51 })).status).toBe(400);
    expect((await put({ ...base, maxConcurrentRequests: 2.5 })).status).toBe(400);
    expect((await put({ ...base, maxConcurrentRequests: '3' })).status).toBe(400);
  });

  it('saves the decision settings and keeps an omitted field', async () => {
    const base = { baseUrl: 'http://x/v1', model: 'm' };
    let res = await put({
      ...base,
      decisionBaseUrl: 'https://or.test/api/v1/',
      decisionModel: ' typesafe/jev-1.16 ',
      applyThreshold: 0.9,
      uncertainThreshold: 0.4,
    });
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({
      decisionBaseUrl: 'https://or.test/api/v1',
      decisionModel: 'typesafe/jev-1.16',
      applyThreshold: 0.9,
      uncertainThreshold: 0.4,
    });
    res = await put({ ...base, applyThreshold: 0.95 });
    expect(res.body.settings).toMatchObject({
      decisionBaseUrl: 'https://or.test/api/v1',
      applyThreshold: 0.95,
      uncertainThreshold: 0.4,
    });
    expect(getLlmSettings(db).applyThreshold).toBe(0.95);
  });

  it('validates the decision settings', async () => {
    const base = {
      baseUrl: 'http://x/v1',
      model: 'm',
      applyThreshold: 0.8,
      uncertainThreshold: 0.5,
    };
    expect((await put({ ...base, decisionBaseUrl: 'ftp://x' })).status).toBe(400);
    expect((await put({ ...base, decisionModel: 4 })).status).toBe(400);
    expect((await put({ ...base, applyThreshold: 1.5 })).status).toBe(400);
    expect((await put({ ...base, uncertainThreshold: -0.1 })).status).toBe(400);
    expect((await put({ ...base, applyThreshold: '0.5' })).status).toBe(400);
    const res = await put({ ...base, applyThreshold: 0.4 });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('uncertainThreshold');
  });

  it('tests the endpoint with a bearer key', async () => {
    await put({ baseUrl: 'http://llm.test/v1', model: 'm', apiKey: 'k1' });
    handler = () => new Response(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }));
    const res = await request(app).post('/api/settings/llm/test').set('Cookie', adminCookie);
    expect(res.body).toEqual({ ok: true, models: ['a', 'b'] });
    expect(calls[0]!.url).toBe('http://llm.test/v1/models');
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe('Bearer k1');
  });

  it('reports a failed test', async () => {
    await put({ baseUrl: 'http://llm.test/v1', model: 'm', apiKey: '' });
    handler = () => new Response('nope', { status: 401 });
    let res = await request(app).post('/api/settings/llm/test').set('Cookie', adminCookie);
    expect(res.body.ok).toBe(false);
    expect(res.body.error).toContain('401');

    handler = () => {
      throw new Error('connect ECONNREFUSED');
    };
    res = await request(app).post('/api/settings/llm/test').set('Cookie', adminCookie);
    expect(res.body).toEqual({ ok: false, error: 'connect ECONNREFUSED' });
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('reports a test with no endpoint', async () => {
    await put({ baseUrl: '', model: '' });
    const res = await request(app).post('/api/settings/llm/test').set('Cookie', adminCookie);
    expect(res.body.ok).toBe(false);
  });
});
