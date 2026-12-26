import * as crypto from 'node:crypto';

export function simpleTokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
