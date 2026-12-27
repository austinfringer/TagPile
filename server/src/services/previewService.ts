import type Database from 'better-sqlite3';
import { ImagePreviews } from './previews/image.ts';
import type {
  FingerprintPixels,
  GetSource,
  PreviewAsset,
  PreviewGenerator,
  PreviewSource,
} from './previews/types.ts';
import { VideoPreviews } from './previews/video.ts';

export type {
  FingerprintPixels,
  GetSource,
  PreviewGenerator,
  PreviewSource,
} from './previews/types.ts';

export type PreviewAssetInfo = { name: string; mime: string; info: Record<string, unknown> };

export type PreviewRecord = {
  hash: string;
  kind: string | null;
  thumbnail: { mime: string; data: Buffer } | null;
  assets: PreviewAssetInfo[];
};

export type PreviewLookup = PreviewRecord | 'pending' | 'failed';

export type PreviewSettings = {
  maxBytes?: number;
  generators?: PreviewGenerator[];
  concurrency?: number;
};

export const DEFAULT_PREVIEW_CONCURRENCY = 2;

export const STACK_SIZE = 600;

const FAILURE_RETRY_MS = 60_000;

const TRIM_INTERVAL = 50;

type Task = {
  getSource: GetSource;
  promise: Promise<PreviewRecord>;
  resolve: (record: PreviewRecord) => void;
  reject: (err: unknown) => void;
};

function createTask(getSource: GetSource): Task {
  let resolve!: Task['resolve'];
  let reject!: Task['reject'];
  const promise = new Promise<PreviewRecord>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => {});
  return { getSource, promise, resolve, reject };
}

export const DEFAULT_PREVIEW_CACHE_BYTES = 2 * 1024 ** 3;

const CACHE_VERSION = 3;

type PreviewRow = {
  hash: string;
  kind: string | null;
  mime: string | null;
  thumbnail: Buffer | null;
};
type AssetRow = { hash: string; name: string; mime: string; info: string | null };

export class PreviewService {
  private db: Database.Database;
  private maxBytes: number;
  private generators = new Map<string, PreviewGenerator>();
  private concurrency: number;
  private tasks = new Map<string, Task>();
  private waitingLane: string[] = [];
  private stacks = new Map<string, string[]>();
  private lastTurn = new Map<string, number>();
  private turnCounter = 0;
  private running = new Map<string, Task>();
  private failures = new Map<string, number>();
  private generatedSinceTrim = 0;

  constructor(database: Database.Database, settings: PreviewSettings = {}) {
    this.db = database;
    this.maxBytes = settings.maxBytes ?? DEFAULT_PREVIEW_CACHE_BYTES;
    this.concurrency = Math.max(1, settings.concurrency ?? DEFAULT_PREVIEW_CONCURRENCY);
    for (const generator of settings.generators ?? [new ImagePreviews(), new VideoPreviews()]) {
      for (const ext of generator.extensions) this.generators.set(ext, generator);
    }
    this.createTables();
  }

  get extensions(): string[] {
    return [...this.generators.keys()];
  }

  canFingerprint(extension: string | null): boolean {
    if (!extension) return false;
    return typeof this.generators.get(extension.toLowerCase())?.fingerprintPixels === 'function';
  }

  async fingerprintPixels(source: PreviewSource): Promise<FingerprintPixels | null> {
    const generator = this.generators.get(source.extension.toLowerCase());
    return generator?.fingerprintPixels ? generator.fingerprintPixels(source) : null;
  }

  private createTables() {
    if (this.db.pragma('user_version', { simple: true }) !== CACHE_VERSION) {
      this.db.exec(`
        DROP TABLE IF EXISTS previews;
        DROP TABLE IF EXISTS preview_assets;
        DROP TABLE IF EXISTS preview_strips;
        PRAGMA user_version = ${CACHE_VERSION};
      `);
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS previews (
        hash TEXT PRIMARY KEY,
        kind TEXT,
        mime TEXT,
        thumbnail BLOB,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE TABLE IF NOT EXISTS preview_assets (
        hash TEXT NOT NULL,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        data BLOB NOT NULL,
        info TEXT,
        PRIMARY KEY (hash, name)
      );
      CREATE INDEX IF NOT EXISTS previews_age ON previews (created_at DESC, hash, size);
    `);
  }

  private async generate(hash: string, getSource: GetSource): Promise<PreviewRecord> {
    const source = await getSource(hash);
    const generator = this.generators.get(source.extension.toLowerCase());
    const result = generator ? await generator.generate(source) : null;
    const kind = result ? generator!.kind : null;
    const thumbnail = result?.thumbnail ?? null;
    const assets = Object.entries(result?.assets ?? {});
    this.save(hash, kind, thumbnail, assets);
    return {
      hash,
      kind,
      thumbnail,
      assets: assets.map(([name, a]) => ({ name, mime: a.mime, info: a.info ?? {} })),
    };
  }

  private save(
    hash: string,
    kind: string | null,
    thumbnail: PreviewAsset | null,
    assets: [string, PreviewAsset][],
  ) {
    const size = assets.reduce(
      (sum, [, a]) => sum + a.data.length,
      hash.length + (thumbnail?.data.length ?? 0),
    );
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM preview_assets WHERE hash = ?').run(hash);
      this.db
        .prepare(
          'INSERT OR REPLACE INTO previews (hash, kind, mime, thumbnail, size) VALUES (?, ?, ?, ?, ?)',
        )
        .run(hash, kind, thumbnail?.mime ?? null, thumbnail?.data ?? null, size);
      const insert = this.db.prepare(
        'INSERT INTO preview_assets (hash, name, mime, data, info) VALUES (?, ?, ?, ?, ?)',
      );
      for (const [name, a] of assets) {
        insert.run(hash, name, a.mime, a.data, a.info ? JSON.stringify(a.info) : null);
      }
    })();
  }

  private taskFor(hash: string, getSource: GetSource): Task {
    let task = this.running.get(hash) ?? this.tasks.get(hash);
    if (!task) {
      task = createTask(getSource);
      this.tasks.set(hash, task);
    }
    return task;
  }

  private enqueueWaiting(hashes: string[], getSource: GetSource): Promise<PreviewRecord>[] {
    const promises = hashes.map((hash) => {
      const task = this.taskFor(hash, getSource);
      if (!this.running.has(hash) && !this.waitingLane.includes(hash)) this.waitingLane.push(hash);
      return task.promise;
    });
    this.pump();
    return promises;
  }

  private pushStack(clientId: string, hashes: string[], getSource: GetSource) {
    const stack = this.stacks.get(clientId) ?? [];
    const pushed = new Set(hashes.filter((hash) => !this.running.has(hash)));
    const kept = stack.filter((hash) => !pushed.has(hash));
    for (const hash of [...pushed].reverse()) {
      this.taskFor(hash, getSource);
      kept.push(hash);
    }
    const dropped = kept.splice(0, Math.max(0, kept.length - STACK_SIZE));
    this.stacks.set(clientId, kept);
    for (const hash of dropped) this.release(hash);
    this.pump();
  }

  private release(hash: string) {
    if (this.waitingLane.includes(hash)) return;
    for (const stack of this.stacks.values()) if (stack.includes(hash)) return;
    this.tasks.delete(hash);
  }

  private nextHash(): string | undefined {
    while (this.waitingLane.length > 0) {
      const hash = this.waitingLane.shift()!;
      if (this.tasks.has(hash)) return hash;
    }
    for (;;) {
      let next: string | undefined;
      for (const clientId of this.stacks.keys()) {
        if (next === undefined || this.turn(clientId) < this.turn(next)) next = clientId;
      }
      if (next === undefined) return undefined;
      const stack = this.stacks.get(next)!;
      let hash: string | undefined;
      while ((hash = stack.pop()) !== undefined && !this.tasks.has(hash));
      if (stack.length === 0) {
        this.stacks.delete(next);
        this.lastTurn.delete(next);
      } else this.lastTurn.set(next, ++this.turnCounter);
      if (hash !== undefined) return hash;
    }
  }

  private turn(clientId: string): number {
    return this.lastTurn.get(clientId) ?? 0;
  }

  private idle() {
    return this.running.size === 0 && this.tasks.size === 0;
  }

  private pump() {
    while (this.running.size < this.concurrency) {
      const hash = this.nextHash();
      if (hash === undefined) return;
      const task = this.tasks.get(hash)!;
      this.tasks.delete(hash);
      this.running.set(hash, task);
      void this.run(hash, task);
    }
  }

  private async run(hash: string, task: Task) {
    let result: { record: PreviewRecord } | { error: unknown };
    try {
      result = { record: await this.generate(hash, task.getSource) };
    } catch (error) {
      result = { error };
    }
    this.running.delete(hash);
    this.generatedSinceTrim++;
    if (this.generatedSinceTrim >= TRIM_INTERVAL || this.idle()) {
      this.generatedSinceTrim = 0;
      this.clearUnused();
    }
    if ('record' in result) {
      this.failures.delete(hash);
      task.resolve(result.record);
    } else {
      this.failures.set(hash, Date.now());
      task.reject(result.error);
    }
    this.pump();
  }

  public async preparePreview(hash: string, getSource: GetSource) {
    await this.enqueueWaiting([hash], getSource)[0];
  }

  public requestPreviews(
    clientId: string,
    fileHashes: string[],
    getSource: GetSource,
  ): Map<string, PreviewLookup> {
    const lookups = new Map<string, PreviewLookup>(this.readCached(fileHashes));
    const now = Date.now();
    const missing: string[] = [];
    for (const hash of fileHashes) {
      if (lookups.has(hash)) continue;
      const failedAt = this.failures.get(hash);
      if (failedAt !== undefined && now - failedAt < FAILURE_RETRY_MS) {
        lookups.set(hash, 'failed');
        continue;
      }
      this.failures.delete(hash);
      lookups.set(hash, 'pending');
      missing.push(hash);
    }
    if (missing.length > 0) this.pushStack(clientId, missing, getSource);
    return lookups;
  }

  public async getPreviews(fileHashes: string[], getSource: GetSource): Promise<PreviewRecord[]> {
    if (fileHashes.length === 0) return [];
    const records = this.readCached(fileHashes);
    const missing = [...new Set(fileHashes)].filter((hash) => !records.has(hash));
    const made = await Promise.all(this.enqueueWaiting(missing, getSource));
    missing.forEach((hash, i) => records.set(hash, made[i]!));
    return fileHashes.map((hash) => records.get(hash)!);
  }

  private readCached(fileHashes: string[]): Map<string, PreviewRecord> {
    const records = new Map<string, PreviewRecord>();
    if (fileHashes.length === 0) return records;
    const marks = fileHashes.map(() => '?').join(',');
    const rows = this.db
      .prepare(`SELECT hash, kind, mime, thumbnail FROM previews WHERE hash IN (${marks})`)
      .all(fileHashes) as PreviewRow[];
    const assetRows = this.db
      .prepare(`SELECT hash, name, mime, info FROM preview_assets WHERE hash IN (${marks})`)
      .all(fileHashes) as AssetRow[];

    for (const row of rows) {
      records.set(row.hash, {
        hash: row.hash,
        kind: row.kind,
        thumbnail: row.mime && row.thumbnail ? { mime: row.mime, data: row.thumbnail } : null,
        assets: [],
      });
    }
    for (const a of assetRows) {
      const info = a.info ? (JSON.parse(a.info) as Record<string, unknown>) : {};
      records.get(a.hash)?.assets.push({ name: a.name, mime: a.mime, info });
    }
    return records;
  }

  public async getAsset(
    hash: string,
    name: string,
    getSource: GetSource,
  ): Promise<{ mime: string; data: Buffer } | null> {
    await this.getPreviews([hash], getSource);
    return (
      (this.db
        .prepare('SELECT mime, data FROM preview_assets WHERE hash = ? AND name = ?')
        .get(hash, name) as { mime: string; data: Buffer } | undefined) ?? null
    );
  }

  private clearUnused() {
    this.db
      .prepare(
        `DELETE FROM previews WHERE hash IN (
           SELECT hash FROM (
             SELECT hash, SUM(size) OVER (ORDER BY created_at DESC, hash) AS total FROM previews
           ) WHERE total > ?
         )`,
      )
      .run(this.maxBytes);
    this.db.exec('DELETE FROM preview_assets WHERE hash NOT IN (SELECT hash FROM previews)');
  }
}
