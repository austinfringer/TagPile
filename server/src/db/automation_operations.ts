import { randomUUID } from 'node:crypto';
import type { Db } from './index.ts';
import { ValidationError } from './errors.ts';
import { inClause, type LibraryRole } from './library_operations.ts';
import {
  AUTOMATION_VISIBILITIES,
  type AutomationRecord,
  type AutomationVisibility,
} from './types.ts';

export type AutomationInput = {
  name: string;
  jobType: string;
  options: unknown;
  selection: { directories: string[]; ignorePaths: string[] } | null;
  visibility: AutomationVisibility;
};

export function validateAutomationName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed.length < 1 || trimmed.length > 100) {
    throw new ValidationError('name must be 1 to 100 characters');
  }
  return trimmed;
}

function validateVisibility(visibility: unknown): AutomationVisibility {
  if (
    typeof visibility !== 'string' ||
    !(AUTOMATION_VISIBILITIES as readonly string[]).includes(visibility)
  ) {
    throw new ValidationError(`visibility must be one of ${AUTOMATION_VISIBILITIES.join(', ')}`);
  }
  return visibility as AutomationVisibility;
}

function writeableInput(input: AutomationInput) {
  return {
    name: validateAutomationName(input.name),
    jobType: input.jobType,
    options: JSON.stringify(input.options ?? null),
    selection: input.selection ? JSON.stringify(input.selection) : null,
    visibility: validateVisibility(input.visibility),
  };
}

export function createAutomation(
  db: Db,
  input: AutomationInput & { libraryId: number; createdBy: string },
): AutomationRecord {
  const values = writeableInput(input);
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO automations (
       id, library_id, name, job_type, options, selection, visibility, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.libraryId,
    values.name,
    values.jobType,
    values.options,
    values.selection,
    values.visibility,
    input.createdBy,
    now,
    now,
  );
  return getAutomation(db, id)!;
}

export function getAutomation(db: Db, id: string): AutomationRecord | undefined {
  return db.prepare<[string], AutomationRecord>('SELECT * FROM automations WHERE id = ?').get(id);
}

export function listAutomations(db: Db, libraryIds: readonly number[]): AutomationRecord[] {
  if (libraryIds.length === 0) return [];
  const { sql, params } = inClause(libraryIds);
  return db
    .prepare(`SELECT * FROM automations WHERE library_id IN (${sql}) ORDER BY name COLLATE NOCASE`)
    .all(...params) as AutomationRecord[];
}

export function updateAutomation(
  db: Db,
  id: string,
  input: AutomationInput,
): AutomationRecord | undefined {
  const values = writeableInput(input);
  const result = db
    .prepare(
      `UPDATE automations
       SET name = ?, job_type = ?, options = ?, selection = ?, visibility = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      values.name,
      values.jobType,
      values.options,
      values.selection,
      values.visibility,
      new Date().toISOString(),
      id,
    );
  return result.changes > 0 ? getAutomation(db, id) : undefined;
}

export function deleteAutomation(db: Db, id: string): boolean {
  return db.prepare('DELETE FROM automations WHERE id = ?').run(id).changes > 0;
}

export function canSeeAutomation(
  record: AutomationRecord,
  viewer: { userId: string; isAdmin: boolean; role: LibraryRole | null },
): boolean {
  if (viewer.isAdmin) return true;
  if (viewer.role === null) return false;
  switch (record.visibility) {
    case 'private':
      return record.created_by === viewer.userId;
    case 'admins':
      return false;
    case 'owners':
      return !!viewer.role.can_manage_library;
    case 'editors':
      return !!viewer.role.can_tag_files;
    case 'members':
      return true;
  }
}
