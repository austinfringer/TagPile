/** The client copy of the status types of the Decision model job
 *  (`server/src/JobModules/decision.ts`). */

export type Verdict = 'applied' | 'uncertain' | 'rejected' | 'refused' | 'invalid';

export interface DecisionEntry {
  tagId: number;
  tag: string;
  probability: number | null;
  verdict: Verdict;
  reason?: string;
}

export interface DecisionFileLog {
  fileId: number;
  path: string;
  durationMs: number;
  state: string[];
  skipped: string[];
  entries: DecisionEntry[];
  usage?: unknown;
  error?: string;
  note?: string;
}

export interface DecisionReviewFile {
  fileId: number;
  path: string;
  entries: DecisionEntry[];
}

export const VERDICT_LABELS: Record<Verdict, string> = {
  applied: 'Applied',
  uncertain: 'Uncertain',
  rejected: 'Rejected',
  refused: 'Refused',
  invalid: 'Invalid',
};

/** A probability as a percentage with one decimal, e.g. `87.5%`; `-` when there is none. */
export function formatProbability(probability: number | null): string {
  return probability === null ? '-' : `${(probability * 100).toFixed(1)}%`;
}

/** The short label of an entry in a pill, e.g. `cat 87.5%`. */
export function entryPillLabel(entry: DecisionEntry): string {
  return entry.probability === null
    ? `${entry.tag} (${VERDICT_LABELS[entry.verdict].toLowerCase()})`
    : `${entry.tag} ${formatProbability(entry.probability)}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The summary line of a file, e.g. `3 questions · 1 applied · 1 uncertain · 420 ms`. */
export function fileSummary(log: DecisionFileLog): string {
  if (log.error) return `Error · ${log.durationMs} ms`;
  if (log.entries.length === 0) {
    return log.skipped.length > 0 ? `${count(log.skipped.length, 'tag', 'tags')} on the file` : '';
  }
  const parts = [count(log.entries.length, 'question', 'questions')];
  for (const verdict of ['applied', 'uncertain', 'refused', 'invalid'] as const) {
    const n = log.entries.filter((entry) => entry.verdict === verdict).length;
    if (n > 0) parts.push(`${n} ${VERDICT_LABELS[verdict].toLowerCase()}`);
  }
  if (log.skipped.length > 0) parts.push(`${log.skipped.length} skipped`);
  parts.push(`${log.durationMs} ms`);
  return parts.join(' · ');
}

/** The entries of a file, with the highest probability first. An entry with no probability
 *  goes last. */
export function sortedEntries(entries: DecisionEntry[]): DecisionEntry[] {
  return [...entries].sort((a, b) => (b.probability ?? -1) - (a.probability ?? -1));
}
