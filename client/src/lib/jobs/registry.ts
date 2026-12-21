import type { Component } from 'svelte';
import type {
  AutomationVisibility,
  JobStatusData,
  JobSummary,
  LibrarySummary,
  SelectionSupport,
} from '../api';
import { formatProcessRate } from './present';

/** A single stat tile on a job card / detail page. */
export interface JobCounter {
  label: string;
  value: string | number;
}

/** What a job type knows about a given job record when presenting it. */
export interface JobTypeContext {
  /** Parsed options the job was started with. */
  options: unknown;
  /** Live counters (active jobs) or the final status snapshot (finished jobs). */
  statusData: JobStatusData | null;
  /** Libraries the user can see, for resolving ids to names. */
  libraries: LibrarySummary[];
  /** How long the job has run, in ms (to now for an active job); null before it starts. */
  elapsedMs?: number | null;
}

/** Props for a job type's options form. The form reports the job-specific options,
 *  without libraryId and selection: `null` while the form is incomplete/invalid. */
export interface JobOptionProps {
  /** The library the job runs in. The form uses it for tag lookups. */
  libraryId: number;
  /** Options to start from when the form edits a saved automation. */
  initial?: Record<string, unknown>;
  /** The job-specific options, without libraryId and selection. */
  onChange: (options: Record<string, unknown> | null) => void;
}

/** Props for a job type's optional full-page detail sections. */
export interface JobDetailsProps {
  job: JobSummary;
  libraries: LibrarySummary[];
}

/**
 * Registers one job type for the Jobs UI. New job modules (server) that want UI support
 * register a definition here: an `Options` form for the New-job inspector, plus how to
 * present the type (`describe` for the subtitle, `counters` for the stat tiles) and, when
 * the job's status carries extra data, a `Details` component for the detail page.
 */
export interface JobTypeDefinition {
  /** Human-readable name, e.g. "Library scan" (also the card/detail title). */
  label: string;
  /** Subtitle under the title, e.g. "Library: Photos / Subfolder: 2023". */
  describe(ctx: JobTypeContext): string;
  /** Stat tiles from the job's status data. */
  counters(ctx: JobTypeContext): JobCounter[];
  /** The key in the job's status data that counts the files the job has processed. */
  processedKey: string;
  /** Which selection kinds the job accepts; must match the server module. */
  selection: SelectionSupport;
  /** The widest visibility whose members can all run this job with these options. */
  minimumVisibility(options: unknown): 'owners' | 'editors' | 'members';
  /** The inspector's options form for this type. */
  Options: Component<JobOptionProps>;
  /** Optional extra sections on the job detail page (below the counters). */
  Details?: Component<JobDetailsProps>;
}

const registry = new Map<string, JobTypeDefinition>();

export function registerJobType(type: string, definition: JobTypeDefinition): void {
  registry.set(type, definition);
}

export function jobTypeDefinition(type: string): JobTypeDefinition | undefined {
  return registry.get(type);
}

/** Registered types for the inspector's job-type dropdown, in registration order. */
export function jobTypes(): { type: string; label: string }[] {
  return [...registry.entries()].map(([type, def]) => ({ type, label: def.label }));
}

/** Presentation for any job, falling back gracefully for unregistered types. */
export function jobLabel(type: string): string {
  return jobTypeDefinition(type)?.label ?? type;
}

const RANK = { private: 0, admins: 0, owners: 1, editors: 2, members: 3 } as const;

/** A warning when some users who can see the automation cannot run it; null when all can. */
export function visibilityWarning(
  type: string,
  visibility: AutomationVisibility,
  options: unknown,
): string | null {
  const definition = jobTypeDefinition(type);
  if (!definition) return null;
  return RANK[visibility] > RANK[definition.minimumVisibility(options)]
    ? 'Some users who can see this automation do not have the library permission to run it.'
    : null;
}

export function jobSubtitle(ctx: JobTypeContext & { type: string }): string {
  if (ctx.statusData === null && ctx.options === null) return '';
  return jobTypeDefinition(ctx.type)?.describe(ctx) ?? '';
}

export function jobCounters(ctx: JobTypeContext & { type: string }): JobCounter[] {
  const definition = jobTypeDefinition(ctx.type);
  if (!definition) return [];
  const processed = ctx.statusData?.[definition.processedKey];
  return [
    ...definition.counters(ctx),
    {
      label: 'Process rate',
      value: formatProcessRate(
        typeof processed === 'number' ? processed : 0,
        ctx.elapsedMs ?? null,
      ),
    },
  ];
}
