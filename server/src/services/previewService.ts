//The preview cache. It does not know any media format: it picks the generator for the file
//extension (`services/previews/`), stores the result by content hash, and gives it back.
//Each preview is one thumbnail plus optional named assets. A file with no generator, or one
//that its generator cannot read, gets an empty row, so it is not tried again.
//
//All generation goes through one scheduler that makes `concurrency` previews at the same time
//(2 by default). `requestPreviews` does not wait for it: it answers from the cache, pushes the
//rest on the stack of the client, and reports them as pending, so the client can poll. Each
//client has its own stack, so its newest request (the page on screen) runs first. A stack
//holds at most STACK_SIZE hashes: a push drops the oldest hashes from the bottom, so the
//client never has to cancel a request. The scheduler takes turns between the clients.
//Callers that wait for a preview (`getPreviews`) use a separate lane that runs first and
//drops nothing.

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

/** An asset without its bytes: what the client needs to know before it asks for it. */
export type PreviewAssetInfo = { name: string; mime: string; info: Record<string, unknown> };

export type PreviewRecord = {
  hash: string;
  /** The generator kind, or null when the file has no preview. */
  kind: string | null;
  thumbnail: { mime: string; data: Buffer } | null;
  assets: PreviewAssetInfo[];
};

/** The answer of `requestPreviews` for one hash: the cached record, `'pending'` while it
 *  waits in the queue, or `'failed'` when its last generation threw a short time ago. */
export type PreviewLookup = PreviewRecord | 'pending' | 'failed';

export type PreviewSettings = {
  maxSize?: number;
  /** The subsystems, one for each media kind. */
  generators?: PreviewGenerator[];
  /** Previews made at the same time. Keep it low: the host can be very small. */
  concurrency?: number;
};

/** Previews made at the same time when the settings do not say. */
export const DEFAULT_PREVIEW_CONCURRENCY = 2;

/** Hashes that can wait on the stack of one client. It must hold one full batch request
 *  (`MAX_BATCH_PREVIEWS`). A push drops the oldest hashes from the bottom. */
export const STACK_SIZE = 600;

/** How long a failed generation is reported as failed before a request tries it again. */
const FAILURE_RETRY_MS = 60_000;

/** The cache trims itself after this many generations, and when no work waits. */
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
  //A preview on a stack may have no one awaiting it (`requestPreviews`).
  promise.catch(() => {});
  return { getSource, promise, resolve, reject };
}

/** Rows kept in the cache. It must be larger than one batch request (`MAX_BATCH_PREVIEWS`),
 *  or the cleanup deletes previews that the same request just made. */
export const DEFAULT_PREVIEW_CACHE_SIZE = 2000;

/** Increase when the stored format changes. The cache is disposable, so a database with a
 *  different version is emptied and made again. */
const CACHE_VERSION = 2;

type PreviewRow = {
  hash: string;
  kind: string | null;
  mime: string | null;
  thumbnail: Buffer | null;
};
type AssetRow = { hash: string; name: string; mime: string; info: string | null };

export class PreviewService {
  private db: Database.Database;
  private maxSize: number;
  private generators = new Map<string, PreviewGenerator>();
  private concurrency: number;
  /** The task of each hash that waits for generation, on a stack or in the waiting lane. */
  private tasks = new Map<string, Task>();
  /** Hashes that a caller waits for, first in first out. They run before the stacks. */
  private waitingLane: string[] = [];
  /** The hashes of each client, the top (the next to run) at the end. */
  private stacks = new Map<string, string[]>();
  private lastTurn = new Map<string, number>();
  private turnCounter = 0;
  private running = new Map<string, Task>();
  /** The time of the last failed generation of each hash. */
  private failures = new Map<string, number>();
  private generatedSinceTrim = 0;

  constructor(database: Database.Database, settings: PreviewSettings = {}) {
    this.db = database;
    this.maxSize = settings.maxSize ?? DEFAULT_PREVIEW_CACHE_SIZE;
    this.concurrency = Math.max(1, settings.concurrency ?? DEFAULT_PREVIEW_CONCURRENCY);
    for (const generator of settings.generators ?? [new ImagePreviews(), new VideoPreviews()]) {
      for (const ext of generator.extensions) this.generators.set(ext, generator);
    }
    this.createTables();
  }

  /** Lowercase extensions that some generator accepts: the files that can have a preview. */
  get extensions(): string[] {
    return [...this.generators.keys()];
  }

  /** True when a generator for this extension can give fingerprint pixels. */
  canFingerprint(extension: string | null): boolean {
    if (!extension) return false;
    return typeof this.generators.get(extension.toLowerCase())?.fingerprintPixels === 'function';
  }

  /** The fingerprint pixels of a file, or null when no generator supports its extension. */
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
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM preview_assets WHERE hash = ?').run(hash);
      this.db
        .prepare(
          'INSERT OR REPLACE INTO previews (hash, kind, mime, thumbnail) VALUES (?, ?, ?, ?)',
        )
        .run(hash, kind, thumbnail?.mime ?? null, thumbnail?.data ?? null);
      const insert = this.db.prepare(
        'INSERT INTO preview_assets (hash, name, mime, data, info) VALUES (?, ?, ?, ?, ?)',
      );
      for (const [name, a] of assets) {
        insert.run(hash, name, a.mime, a.data, a.info ? JSON.stringify(a.info) : null);
      }
    })();
  }

  /** The task of a hash that is running or waiting, or a new task. */
  private taskFor(hash: string, getSource: GetSource): Task {
    let task = this.running.get(hash) ?? this.tasks.get(hash);
    if (!task) {
      task = createTask(getSource);
      this.tasks.set(hash, task);
    }
    return task;
  }

  /** Puts the hashes in the waiting lane and returns one promise for each. */
  private enqueueWaiting(hashes: string[], getSource: GetSource): Promise<PreviewRecord>[] {
    const promises = hashes.map((hash) => {
      const task = this.taskFor(hash, getSource);
      if (!this.running.has(hash) && !this.waitingLane.includes(hash)) this.waitingLane.push(hash);
      return task.promise;
    });
    this.pump();
    return promises;
  }

  /** Pushes the hashes on the stack of the client, so the first hash runs first. A hash that
   *  is already on the stack moves to the top. When the stack is over STACK_SIZE, the hashes
   *  at the bottom fall off. */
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

  /** Forgets the task of a hash that no stack and no lane holds any more. */
  private release(hash: string) {
    if (this.waitingLane.includes(hash)) return;
    for (const stack of this.stacks.values()) if (stack.includes(hash)) return;
    this.tasks.delete(hash);
  }

  /** The next hash to make: the waiting lane first, then the top of the stack of the client
   *  that had the longest wait. */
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

  /** When the client had its last turn. A client with no turn yet comes first. */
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
    //Trim before the waiters continue, so they see the final state of the cache.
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

  //Just make the preview for the given file hash
  public async preparePreview(hash: string, getSource: GetSource) {
    await this.enqueueWaiting([hash], getSource)[0];
  }

  /** Answers at once from the cache and pushes the hashes that are not in it on the stack of
   *  the client; the first hash runs first. A hash whose generation failed less than
   *  `FAILURE_RETRY_MS` ago is `'failed'` and is not pushed. */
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

  /** The records of every hash, made through the queue when they are not in the cache. */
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

  /** One named asset of a preview. Makes the preview first when it is not in the cache. */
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
    this.db.exec(`
      DELETE FROM previews WHERE hash NOT IN
        (SELECT hash FROM previews ORDER BY created_at DESC LIMIT ${this.maxSize});
      DELETE FROM preview_assets WHERE hash NOT IN (SELECT hash FROM previews);
    `);
  }
}
