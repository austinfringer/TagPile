import { delimiter, isAbsolute, resolve } from 'node:path';

export interface TlsFiles {
  certFile: string;
  keyFile: string;
}

export interface Config {
  port: number;
  host: string;
  databasePath: string;
  isProduction: boolean;
  jwtSecret: string;
  libraryRoots: string[];
  ffmpegPath: string | null;
  tls: TlsFiles | null;
  cookieSecure: boolean;
  trustProxy: boolean | number | string;
}

function parseLibraryRoots(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      if (!isAbsolute(entry)) {
        throw new Error(`Invalid LIBRARY_ROOTS: "${entry}" is not an absolute path`);
      }
      return resolve(entry);
    });
}

function parseBoolean(name: string, raw: string | undefined): boolean | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new Error(`Invalid ${name}: ${raw} (use true or false)`);
}

function parseTls(env: NodeJS.ProcessEnv): TlsFiles | null {
  const certFile = env.TLS_CERT_FILE || undefined;
  const keyFile = env.TLS_KEY_FILE || undefined;
  if (!certFile && !keyFile) return null;
  if (!certFile || !keyFile) {
    throw new Error('Set both TLS_CERT_FILE and TLS_KEY_FILE, or neither');
  }
  return { certFile, keyFile };
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (raw === undefined || raw === '' || raw === 'false' || raw === '0') return false;
  if (raw === 'true') return true;
  return /^\d+$/.test(raw) ? Number(raw) : raw;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  const tls = parseTls(env);

  return {
    port,
    host: env.HOST ?? '0.0.0.0',
    databasePath: env.DATABASE_PATH ?? './data/tagpile.sqlite',
    isProduction: env.NODE_ENV === 'production',
    jwtSecret: env.JWT_SECRET ?? '',
    libraryRoots: parseLibraryRoots(env.LIBRARY_ROOTS),
    ffmpegPath: env.FFMPEG_PATH || null,
    tls,
    cookieSecure: parseBoolean('COOKIE_SECURE', env.COOKIE_SECURE) ?? tls !== null,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
  };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export const isLoopbackHost = (host: string) => LOOPBACK_HOSTS.has(host) || /^127\./.test(host);
