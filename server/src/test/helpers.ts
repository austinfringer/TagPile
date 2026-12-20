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

/** The names of the migrations from `first` to the last one, for upgrade tests. A test that
 *  lists them by hand breaks each time a migration is added. */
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

/** Inserts a user directly into the db and returns it along with its plaintext password. */
export function createTestUser(db: Db, overrides: Partial<TestUser> = {}): TestUser {
  const { username, email, password, isAdmin } = { ...DEFAULT_TEST_USER, ...overrides };
  createUser(db, username, email, bcrypt.hashSync(password, 10), isAdmin);
  const user = getUserByUsername(db, username);
  if (!user) {
    throw new Error(`Failed to create test user ${username}`);
  }
  return { id: user.id, username, email, password, isAdmin };
}

/** Creates a test user and logs them in, returning the user and a `Cookie` header carrying
 *  the resulting session cookies (`jwt` and `refreshToken`) for use on subsequent requests. */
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
  /** Default: `hash-<libraryId>-<path>`. */
  hash?: string;
  /** Default: 1. */
  size?: number;
  /** Default: locationMetadata(path, 0, 0). Pass null for no metadata. */
  metadata?: LocationMetadata | null;
  missing?: boolean;
  /** Default: now (from createLocation). Pass 0 for a location that a scan finds stale. */
  lastSeen?: number;
};

/** Adds a location for a seed. Returns the location id. */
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

/** Creates a file and its first location. Returns the file id. */
export function seedFile(db: Db, seed: SeedFile): number {
  const hash = seed.hash ?? `hash-${seed.libraryId}-${seed.path}`;
  const fileId =
    findFileByContent(db, seed.libraryId, hash) ??
    createFile(db, seed.libraryId, hash, seed.size ?? 1);
  seedLocation(db, fileId, seed);
  return fileId;
}

/** Creates a file with no location (an orphan). Returns the file id. */
export function seedOrphanFile(db: Db, libraryId: number, hash: string, size = 1): number {
  return createFile(db, libraryId, hash, size);
}
