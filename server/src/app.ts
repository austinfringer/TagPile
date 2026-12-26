import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db/index.ts';
import type { Config } from './config.ts';
import type { AppServices } from './services/index.ts';

import { accountRouter, authRouter, authMiddleware, verifyJwtCookie } from './routes/auth.ts';
import { healthRouter } from './routes/health.ts';
import { invitationRedemptionRouter } from './routes/invitationRedemption.ts';
import { invitationsRouter } from './routes/invitations.ts';
import { jobRouter } from './routes/jobs.ts';
import { automationsRouter } from './routes/automations.ts';
import { filesRouter } from './routes/files.ts';
import { librariesRouter } from './routes/libraries.ts';
import { libraryFilesRouter } from './routes/libraryFiles.ts';
import { libraryFoldersRouter } from './routes/libraryFolders.ts';
import { libraryMergesRouter } from './routes/libraryMerges.ts';
import { librarySetsRouter } from './routes/librarySets.ts';
import { librarySelectionRouter } from './routes/librarySelection.ts';
import { libraryScope } from './routes/libraryScope.ts';
import { TAG_IMPORT_PATH, libraryTagsRouter } from './routes/libraryTags.ts';
import { previewsRouter } from './routes/previews.ts';
import { settingsRouter } from './routes/settings.ts';
import { usersRouter } from './routes/users.ts';

export interface StaticAssets {
  get(key: string): Buffer | string | undefined;
}

export interface AppOptions {
  db: Db;
  version: string;
  staticDir?: string;
  staticAssets?: StaticAssets;
  config: Config;
  services: AppServices;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const BODY_ERRORS: Record<number, string> = {
  413: 'Request body too large',
  415: 'Unsupported request body',
};

function bodyErrorStatus(err: unknown): number | null {
  if (!(err instanceof Error) || !('type' in err) || !('status' in err)) return null;
  const { status } = err;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

const isBadPath = (err: unknown): boolean =>
  err instanceof URIError && 'status' in err && err.status === 400;

function mimeTypeFor(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const ext = dot >= 0 ? filename.slice(dot).toLowerCase() : '';
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function createApp({
  db,
  version,
  staticDir,
  staticAssets,
  config,
  services,
}: AppOptions): Express {
  if (!config.jwtSecret) throw new Error('config.jwtSecret is empty');
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  const headers = config.tls
    ? { ...SECURITY_HEADERS, 'Strict-Transport-Security': 'max-age=31536000' }
    : SECURITY_HEADERS;
  app.use((_req, res, next) => {
    res.set(headers);
    next();
  });
  const jsonBody = express.json();
  app.use((req, res, next) => {
    if (req.method === 'POST' && TAG_IMPORT_PATH.test(req.path)) return next();
    jsonBody(req, res, next);
  });

  app.use('/api', authRouter({ db, config }));
  app.use('/api', healthRouter({ db, version, config }));
  app.use('/api/invitation', invitationRedemptionRouter({ db }));
  app.use('/api', authMiddleware({ db, config }));
  app.use('/api', accountRouter({ db, config }));
  app.use('/api', invitationsRouter({ db }));
  app.use('/api', usersRouter({ db }));
  app.use('/api', settingsRouter({ db, llmClient: services.llmClient }));
  app.use('/api', jobRouter({ db, jobManager: services.jobManager }));
  app.use('/api', automationsRouter({ db, jobManager: services.jobManager }));
  app.use('/api', librariesRouter({ db, config }));
  app.use(
    '/api/libraries/:libraryId',
    libraryScope({ db }),
    libraryFilesRouter({ db }),
    libraryFoldersRouter({ db, previewService: services.previewService }),
    libraryMergesRouter({ db }),
    librarySetsRouter({ db }),
    librarySelectionRouter({ db }),
    libraryTagsRouter({ db }),
  );
  app.use('/api', filesRouter({ db }));
  app.use('/api', previewsRouter({ db, previewService: services.previewService }));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  if (staticDir && existsSync(staticDir)) {
    app.use('/assets', express.static(join(staticDir, 'assets')));

    app.get(['/login', '/login.html'], (_req, res) => {
      res.sendFile(join(staticDir, 'login.html'));
    });

    app.get('/{*splat}', async (req, res) => {
      const jwt = await verifyJwtCookie(config, req.headers.cookie);
      if (!jwt) {
        return res.redirect('/login');
      }
      res.sendFile(join(staticDir, 'index.html'));
    });
  } else if (staticAssets) {
    app.get('/assets/{*assetPath}', (req, res) => {
      const raw = (req.params as { assetPath?: string | string[] }).assetPath;
      const rel = Array.isArray(raw) ? raw.join('/') : (raw ?? '');
      const asset = staticAssets.get(`assets/${rel}`);
      if (asset === undefined) {
        return res.status(404).end();
      }
      res.type(mimeTypeFor(rel)).send(asset);
    });

    app.get(['/login', '/login.html'], (_req, res) => {
      const loginHtml = staticAssets.get('login.html');
      if (loginHtml === undefined) return res.status(404).end();
      res.type('text/html; charset=utf-8').send(loginHtml);
    });

    app.get('/{*splat}', async (req, res) => {
      const jwt = await verifyJwtCookie(config, req.headers.cookie);
      if (!jwt) {
        return res.redirect('/login');
      }
      const indexHtml = staticAssets.get('index.html');
      if (indexHtml === undefined) return res.status(404).end();
      res.type('text/html; charset=utf-8').send(indexHtml);
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = bodyErrorStatus(err);
    if (status !== null) {
      res.status(status).json({ error: BODY_ERRORS[status] ?? 'Invalid request body' });
      return;
    }
    if (isBadPath(err)) {
      res.status(400).json({ error: 'Invalid request path' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
