import type { Db } from './db/index.ts';
import { createInvitation } from './db/invitation_operations.ts';
import { simpleTokenHash } from './helpers.ts';
import * as crypto from 'node:crypto';

export function checkIfFirstTimeSetup(db: Db): string | null {
  const userCount = (db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number })
    .count;
  if (userCount !== 0) return null;

  const code = crypto.randomBytes(32).toString('hex');
  db.transaction(() => {
    db.prepare(
      'UPDATE invitations SET revoked = 1, updated_at = ? WHERE issuer_id IS NULL AND used = 0 AND revoked = 0',
    ).run(new Date().toISOString());
    createInvitation(db, {
      id: crypto.randomUUID(),
      code_hash: simpleTokenHash(code),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      revoked: false,
      used: false,
      is_admin: true,
      issuer_id: null,
      claimant_id: null,
    });
  })();

  console.log(`First time setup complete. Invitation code: ${code}`);
  return code;
}

const JWT_SECRET_META_KEY = 'jwt_secret';

export function ensureJwtSecret(db: Db): string {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(JWT_SECRET_META_KEY) as
    { value: string } | undefined;
  if (row) {
    return row.value;
  }
  const secret = crypto.randomBytes(48).toString('hex');
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(JWT_SECRET_META_KEY, secret);
  return secret;
}
