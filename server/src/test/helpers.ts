import type { Express } from 'express';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase, runMigrations, type Db } from '../db/index.ts';
import { createUser, getUserByUsername } from '../db/auth_operations.ts';
import { migrations } from '../db/migrations.ts';
import {
  createFile,
  createLocation,
  findFileByContent,
  locationMetadata,
  updateLocationMissing,
  type LocationMetadata,
} from '../db/file_operations.ts';
import { createServices, type AppServices } from '../services/index.ts';

export function createTestDb(): Db {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return db;
}

export function namesFrom(first: string): string[] {
  const start = migrations.findIndex((m) => m.name === first);
  if (start < 0) throw new Error(`Unknown migration ${first}`);
  return migrations.slice(start).map((m) => m.name);
}

export function createTestApp(
  db: Db = createTestDb(),
  services: AppServices = createServices(db, openDatabase(':memory:')),
) {
  const config = loadConfig({ JWT_SECRET: 'test-secret' });
  return { db, services, app: createApp({ db, version: 'test', config, services }) };
}

export interface TestUser {
  id: string;
  username: string;
  email: string;
  password: string;
  isAdmin: boolean;
}

const DEFAULT_TEST_USER = {
  username: 'alice',
  email: 'alice@example.com',
  password: 'correct-horse',
  isAdmin: true,
};

export function createTestUser(db: Db, overrides: Partial<TestUser> = {}): TestUser {
  const { username, email, password, isAdmin } = { ...DEFAULT_TEST_USER, ...overrides };
  createUser(db, username, email, bcrypt.hashSync(password, 10), isAdmin);
  const user = getUserByUsername(db, username);
  if (!user) {
    throw new Error(`Failed to create test user ${username}`);
  }
  return { id: user.id, username, email, password, isAdmin };
}

export async function loginTestUser(
  app: Express,
  db: Db,
  overrides: Partial<TestUser> = {},
): Promise<{ user: TestUser; cookie: string }> {
  const user = createTestUser(db, overrides);

  const res = await request(app)
    .post('/api/auth/login')
    .send({ username: user.username, password: user.password });

  const setCookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
  return { user, cookie };
}

export type SeedFile = {
  libraryId: number;
  path: string;
  hash?: string;
  size?: number;
  metadata?: LocationMetadata | null;
  missing?: boolean;
  lastSeen?: number;
};

export function seedLocation(db: Db, fileId: number, seed: SeedFile): number {
  const metadata =
    seed.metadata === undefined ? locationMetadata(seed.path, 0, 0) : (seed.metadata ?? undefined);
  const locationId = createLocation(
    db,
    seed.path,
    seed.libraryId,
    fileId,
    { hash: seed.hash ?? `hash-${seed.libraryId}-${seed.path}`, size: seed.size ?? 1 },
    metadata,
  );
  if (seed.missing) updateLocationMissing(db, locationId);
  if (seed.lastSeen !== undefined) {
    db.prepare('UPDATE locations SET last_seen = ? WHERE location_id = ?').run(
      seed.lastSeen,
      locationId,
    );
  }
  return locationId;
}

export function seedFile(db: Db, seed: SeedFile): number {
  const hash = seed.hash ?? `hash-${seed.libraryId}-${seed.path}`;
  const fileId = findFileByContent(db, seed.libraryId, hash) ?? createFile(db, seed.libraryId);
  seedLocation(db, fileId, seed);
  return fileId;
}

export function seedOrphanFile(db: Db, libraryId: number): number {
  return createFile(db, libraryId);
}
