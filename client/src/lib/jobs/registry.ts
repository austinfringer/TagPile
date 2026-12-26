import type { Component } from 'svelte';
import type {
  AutomationVisibility,
  JobStatusData,
  JobSummary,
  LibrarySummary,
  SelectionSupport,
} from '../api';
import { formatProcessRate } from './present';

export interface JobCounter {
  label: string;
  value: string | number;
}

export interface JobTypeContext {
  options: unknown;
  statusData: JobStatusData | null;
  libraries: LibrarySummary[];
  elapsedMs?: number | null;
}

export interface JobOptionProps {
  libraryId: number;
  initial?: Record<string, unknown>;
  onChange: (options: Record<string, unknown> | null) => void;
}

export interface JobDetailsProps {
  job: JobSummary;
  libraries: LibrarySummary[];
}

export interface JobTypeDefinition {
  label: string;
  describe(ctx: JobTypeContext): string;
  counters(ctx: JobTypeContext): JobCounter[];
  processedKey: string;
  selection: SelectionSupport;
  minimumVisibility(options: unknown): 'owners' | 'editors' | 'members';
  Options: Component<JobOptionProps>;
  Details?: Component<JobDetailsProps>;
}

const registry = new Map<string, JobTypeDefinition>();

export function registerJobType(type: string, definition: JobTypeDefinition): void {
  registry.set(type, definition);
}

export function jobTypeDefinition(type: string): JobTypeDefinition | undefined {
  return registry.get(type);
}

export function jobTypes(): { type: string; label: string }[] {
  return [...registry.entries()].map(([type, def]) => ({ type, label: def.label }));
}

export function jobLabel(type: string): string {
  return jobTypeDefinition(type)?.label ?? type;
}

const RANK = { private: 0, admins: 0, owners: 1, editors: 2, members: 3 } as const;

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
