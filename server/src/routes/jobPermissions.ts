import type { Db } from '../db/index.ts';
import { getUserById } from '../db/auth_operations.ts';
import { getMemberRole } from '../db/library_operations.ts';
import type { Capability } from './libraryScope.ts';

export const LIBRARY_JOBS: Record<string, (options: Record<string, unknown>) => Capability[]> = {
  'library-scan': () => ['can_manage_library'],
  'json-import': (options) => {
    const paths = Array.isArray(options.paths) ? (options.paths as unknown[]) : [];
    const creates =
      options.createIfMissing === true ||
      paths.some(
        (path) => (path as { createIfMissing?: unknown } | null)?.createIfMissing === true,
      );
    return creates ? ['can_tag_files', 'can_create_tag'] : ['can_tag_files'];
  },
  llm: () => ['can_tag_files'],
  decision: () => ['can_tag_files'],
  'similar-images': () => ['can_tag_files'],
};

export const ADMIN_ONLY_DIRECT_START = new Set(['llm', 'decision']);

export const libraryIdOf = (options: unknown): unknown =>
  (options as { libraryId?: unknown } | null)?.libraryId;

export type JobStartCheck = { ok: true } | { ok: false; status: 403 | 404; error: string };

export function checkJobStart(
  db: Db,
  userId: string,
  jobType: unknown,
  options: unknown,
): JobStartCheck {
  const capabilities = typeof jobType === 'string' ? LIBRARY_JOBS[jobType] : undefined;

  if (capabilities) {
    const libraryId = libraryIdOf(options);
    if (typeof libraryId === 'number') {
      const role = getMemberRole(db, libraryId, userId);
      if (!role) return { ok: false, status: 404, error: 'Library not found' };
      if (!capabilities(options as Record<string, unknown>).every((c) => role[c])) {
        return { ok: false, status: 403, error: 'Forbidden' };
      }
    }
    return { ok: true };
  }

  if (!getUserById(db, userId)?.is_admin) return { ok: false, status: 403, error: 'Forbidden' };
  return { ok: true };
}
