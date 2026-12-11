import { Router, type Request } from 'express';
import type { Db } from '../db/index.ts';
import { getUserById } from '../db/auth_operations.ts';
import {
  canSeeAutomation,
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomations,
  updateAutomation,
  validateAutomationName,
} from '../db/automation_operations.ts';
import { ValidationError } from '../db/errors.ts';
import { accessibleLibraryIds, getMemberRole } from '../db/library_operations.ts';
import {
  AUTOMATION_VISIBILITIES,
  type AutomationRecord,
  type AutomationVisibility,
} from '../db/types.ts';
import { parseSelection } from '../JobModules/selection.ts';
import type { JobManager } from '../services/jobManager.ts';
import { checkJobStart } from './jobPermissions.ts';
import { isPositiveInt, parseId, requireAdmin, sendError, userIdOf } from './util.ts';

export type SavedAutomationSelection = { directories: string[]; ignorePaths: string[] };

export interface AutomationSummary {
  id: string;
  libraryId: number;
  name: string;
  jobType: string;
  options: unknown;
  selection: SavedAutomationSelection | null;
  visibility: AutomationVisibility;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  acceptsFiles: boolean;
  acceptsDirectories: boolean;
  /** True when a run accepts `query` (the job reads directories from the database). */
  acceptsQuery: boolean;
  canEdit: boolean;
}

export interface AutomationDeps {
  db: Db;
  jobManager: JobManager;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

function parseSavedSelection(raw: unknown): SavedAutomationSelection | null {
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw)) throw new ValidationError('selection must be an object');
  if (raw.fileIds !== undefined && (!Array.isArray(raw.fileIds) || raw.fileIds.length > 0)) {
    throw new ValidationError('a saved selection cannot hold files');
  }

  const directoriesRaw = raw.directories ?? [];
  const ignorePathsRaw = raw.ignorePaths ?? [];
  if (!isStringArray(directoriesRaw)) {
    throw new ValidationError('selection.directories must be an array of strings');
  }
  if (!isStringArray(ignorePathsRaw)) {
    throw new ValidationError('selection.ignorePaths must be an array of strings');
  }

  if (directoriesRaw.length > 0) {
    try {
      const parsed = parseSelection(
        { selection: { directories: directoriesRaw, ignorePaths: ignorePathsRaw } },
        { directories: true, files: false, source: 'disk' },
        'Automation',
      );
      return { directories: parsed.directories, ignorePaths: parsed.ignorePaths };
    } catch (error) {
      throw new ValidationError((error as Error).message);
    }
  }

  const ignorePaths = ignorePathsRaw.map((pattern) => pattern.trim()).filter(Boolean);
  if (ignorePaths.length === 0) return null;
  return { directories: [], ignorePaths };
}

function stripReserved(raw: unknown): Record<string, unknown> {
  if (!isObject(raw)) throw new ValidationError('options must be an object');
  const options = { ...raw };
  delete options.libraryId;
  delete options.selection;
  delete options.subpath;
  delete options.ignorePaths;
  return options;
}

const runOptionsFor = (
  options: Record<string, unknown>,
  libraryId: number,
  selection: unknown,
) => ({ ...options, libraryId, selection });

type ValidatedBody = {
  name: string;
  visibility: AutomationVisibility;
  jobType: string;
  options: Record<string, unknown>;
  selection: SavedAutomationSelection | null;
};

type BodyValidation =
  { ok: true; value: ValidatedBody } | { ok: false; status: number; error: string };

export function automationsRouter({ db, jobManager }: AutomationDeps) {
  const router = Router();

  const isAdmin = (userId: string) => !!getUserById(db, userId)?.is_admin;

  /** The automation, if the caller is a member of its library and may see it. Admins also need membership. */
  function findVisible(
    req: Request,
  ): { record: AutomationRecord; admin: boolean; userId: string } | null {
    const userId = userIdOf(req);
    const record = getAutomation(db, String(req.params.id));
    if (!record) return null;
    const role = getMemberRole(db, record.library_id, userId);
    const admin = isAdmin(userId);
    if (!role || !canSeeAutomation(record, { userId, isAdmin: admin, role })) return null;
    return { record, admin, userId };
  }

  function present(record: AutomationRecord, admin: boolean): AutomationSummary {
    const support = jobManager.getModule(record.job_type)?.selection;
    return {
      id: record.id,
      libraryId: record.library_id,
      name: record.name,
      jobType: record.job_type,
      options: JSON.parse(record.options),
      selection: record.selection ? JSON.parse(record.selection) : null,
      visibility: record.visibility,
      createdBy: record.created_by,
      createdAt: record.created_at,
      updatedAt: record.updated_at,
      acceptsFiles: support?.files ?? false,
      acceptsDirectories: support?.directories ?? false,
      acceptsQuery: (support?.directories ?? false) && support?.source === 'database',
      canEdit: admin,
    };
  }

  function validateBody(body: unknown, libraryId: number, userId: string): BodyValidation {
    const input = isObject(body) ? body : {};
    const name = validateAutomationName(input.name);
    if (
      typeof input.visibility !== 'string' ||
      !(AUTOMATION_VISIBILITIES as readonly string[]).includes(input.visibility)
    ) {
      throw new ValidationError(`visibility must be one of ${AUTOMATION_VISIBILITIES.join(', ')}`);
    }
    const visibility = input.visibility as AutomationVisibility;

    const jobType = input.jobType;
    const module = typeof jobType === 'string' ? jobManager.getModule(jobType) : undefined;
    if (typeof jobType !== 'string' || !module) {
      throw new ValidationError('Unknown job type');
    }

    const options = stripReserved(input.options ?? {});
    const selection = parseSavedSelection(input.selection);
    const probe = selection?.directories.length
      ? selection
      : {
          ignorePaths: selection?.ignorePaths ?? [],
          ...(module.selection.directories ? { directories: ['.'] } : { fileIds: [1] }),
        };
    const runOptions = runOptionsFor(options, libraryId, probe);
    try {
      jobManager.validateOptions(jobType, runOptions);
    } catch (error) {
      throw new ValidationError((error as Error).message);
    }

    const check = checkJobStart(db, userId, jobType, runOptions);
    if (!check.ok) return { ok: false, status: check.status, error: check.error };
    return { ok: true, value: { name, visibility, jobType, options, selection } };
  }

  router.get('/automations', (req, res) => {
    try {
      const userId = userIdOf(req);
      const admin = isAdmin(userId);
      let libraryIds = accessibleLibraryIds(db, userId);
      if (req.query.libraryId !== undefined) {
        const libraryId = parseId(req.query.libraryId);
        if (libraryId === null) {
          return res.status(400).json({ error: 'libraryId must be a positive integer' });
        }
        libraryIds = libraryIds.includes(libraryId) ? [libraryId] : [];
      }

      let automations = listAutomations(db, libraryIds)
        .filter((record) =>
          canSeeAutomation(record, {
            userId,
            isAdmin: admin,
            role: getMemberRole(db, record.library_id, userId),
          }),
        )
        .map((record) => present(record, admin));
      if (req.query.acceptsFiles === '1') {
        automations = automations.filter((automation) => automation.acceptsFiles);
      }
      if (req.query.acceptsSelection === '1') {
        automations = automations.filter(
          (automation) => automation.acceptsFiles || automation.acceptsDirectories,
        );
      }
      res.status(200).json({ automations });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get('/automations/:id', (req, res) => {
    try {
      const visible = findVisible(req);
      if (!visible) return res.status(404).json({ error: 'Automation not found' });
      res.status(200).json({ automation: present(visible.record, visible.admin) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/automations', (req, res) => {
    try {
      const userId = requireAdmin(db, req, res);
      if (!userId) return;
      const libraryId = isObject(req.body) ? req.body.libraryId : undefined;
      if (!isPositiveInt(libraryId) || !getMemberRole(db, libraryId, userId)) {
        return res.status(404).json({ error: 'Library not found' });
      }

      const validated = validateBody(req.body, libraryId, userId);
      if (!validated.ok) {
        return res.status(validated.status).json({ error: validated.error });
      }
      const record = createAutomation(db, {
        ...validated.value,
        libraryId,
        createdBy: userId,
      });
      res.status(201).json({ automation: present(record, true) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.put('/automations/:id', (req, res) => {
    try {
      const userId = requireAdmin(db, req, res);
      if (!userId) return;
      const visible = findVisible(req);
      if (!visible) return res.status(404).json({ error: 'Automation not found' });
      if (
        isObject(req.body) &&
        req.body.libraryId !== undefined &&
        req.body.libraryId !== visible.record.library_id
      ) {
        return res.status(400).json({ error: 'libraryId cannot change' });
      }

      const validated = validateBody(req.body, visible.record.library_id, userId);
      if (!validated.ok) {
        return res.status(validated.status).json({ error: validated.error });
      }
      const record = updateAutomation(db, visible.record.id, validated.value);
      if (!record) return res.status(404).json({ error: 'Automation not found' });
      res.status(200).json({ automation: present(record, true) });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete('/automations/:id', (req, res) => {
    try {
      const userId = requireAdmin(db, req, res);
      if (!userId) return;
      const visible = findVisible(req);
      if (!visible) return res.status(404).json({ error: 'Automation not found' });
      deleteAutomation(db, visible.record.id);
      res.status(204).send();
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/automations/:id/run', (req, res) => {
    try {
      const visible = findVisible(req);
      if (!visible) return res.status(404).json({ error: 'Automation not found' });
      const { record, userId } = visible;
      const saved = record.selection
        ? (JSON.parse(record.selection) as SavedAutomationSelection)
        : null;
      const body = isObject(req.body) ? req.body : {};
      const { fileIds, directories, query } = body;
      const base =
        fileIds !== undefined || directories !== undefined
          ? {
              directories: directories ?? [],
              fileIds: fileIds ?? [],
              ignorePaths: saved?.ignorePaths ?? [],
            }
          : saved && saved.directories.length > 0
            ? { ...saved, fileIds: [] }
            : null;
      //parseSelection checks the query, and rejects it for a job that reads the disk.
      const selection = base && query !== undefined ? { ...base, query } : base;
      if (!selection) {
        return res.status(400).json({ error: 'This automation needs a selection' });
      }

      const runOptions = runOptionsFor(
        JSON.parse(record.options) as Record<string, unknown>,
        record.library_id,
        selection,
      );
      const check = checkJobStart(db, userId, record.job_type, runOptions);
      if (!check.ok) return res.status(check.status).json({ error: check.error });

      try {
        const id = jobManager.startJob(record.job_type, runOptions, userId, record.id);
        res.status(201).json({ id });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
