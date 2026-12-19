/** Pure helpers that turn the request log of an llm job into a readable view: one group for
 *  each file, one turn for each request, and the parts of each turn in order. */

export interface AppliedEntry {
  tool?: string | null;
  tag: string | null;
  value: string | null;
  valueType?: 'text' | 'number' | 'tag' | null;
  unsure?: boolean;
  outcome: 'applied' | 'duplicate' | 'ignored-value' | 'invalid' | 'found' | 'recommended';
  reason?: string;
  /** recommend_tag only. */
  description?: string;
}

export interface Exchange {
  fileId: number;
  path: string;
  /** 1 for the first request of a file. A job from before turns has none. */
  turn?: number;
  durationMs: number;
  request: { messages: unknown[] };
  response?: {
    status: number;
    content: string | null;
    reasoning_content?: string;
    tool_calls: unknown[];
    finish_reason: string | null;
    usage: unknown;
  };
  error?: string;
  applied: AppliedEntry[];
  /** The result text for each entry of `applied`. A job from before results has none. */
  results?: string[];
  note?: string;
}

export interface FileLog {
  fileId: number;
  path: string;
  /** In turn order. */
  turns: Exchange[];
  /** True when the log dropped the first turns of the file (it keeps the last 50 requests). */
  earlierTurnsMissing: boolean;
}

export const turnOf = (exchange: Exchange): number => exchange.turn ?? 1;

/** Groups the log by file, in the order of the first request of each file. */
export function groupByFile(exchanges: Exchange[]): FileLog[] {
  const byFile = new Map<number, FileLog>();
  for (const exchange of exchanges) {
    let log = byFile.get(exchange.fileId);
    if (!log) {
      log = {
        fileId: exchange.fileId,
        path: exchange.path,
        turns: [],
        earlierTurnsMissing: false,
      };
      byFile.set(exchange.fileId, log);
    }
    log.turns.push(exchange);
  }
  for (const log of byFile.values()) {
    log.turns.sort((a, b) => turnOf(a) - turnOf(b));
    log.earlierTurnsMissing = turnOf(log.turns[0]!) > 1;
  }
  return [...byFile.values()];
}

/** The add_tag entries of a file log that put a tag or a value on the file, or found the tag
 *  already there, in call order. A repeated tag with the same value shows one time. */
export function appliedTags(log: FileLog): AppliedEntry[] {
  const seen = new Set<string>();
  const result: AppliedEntry[] = [];
  for (const turn of log.turns) {
    for (const entry of turn.applied) {
      //An entry from before the tool list has no tool: it is add_tag.
      if (entry.tool && entry.tool !== 'add_tag') continue;
      if (entry.outcome !== 'applied' && entry.outcome !== 'duplicate') continue;
      const key = JSON.stringify([entry.tag, entry.value, entry.valueType ?? null]);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(entry);
    }
  }
  return result;
}

export interface ArgumentView {
  name: string;
  value: string;
}

export interface ToolCallView {
  id: string | null;
  name: string;
  /** The parsed arguments, or null when they are not a JSON object. */
  args: ArgumentView[] | null;
  /** The arguments as the model sent them. */
  rawArgs: string;
  entry: AppliedEntry | null;
  /** The text for the model. Null for a job from before results. */
  result: string | null;
}

export interface UsageView {
  prompt: number | null;
  completion: number | null;
  reasoning: number | null;
  total: number | null;
}

export interface TurnView {
  reasoning: string | null;
  output: string | null;
  calls: ToolCallView[];
  usage: UsageView | null;
}

const THINK = /^\s*<think>([\s\S]*?)(?:<\/think>|$)/;

/** Splits a `<think>...</think>` block at the start of the content from the output. */
export function splitThink(content: string): { reasoning: string | null; output: string } {
  const match = THINK.exec(content);
  if (!match) return { reasoning: null, output: content };
  return { reasoning: match[1]!.trim(), output: content.slice(match[0].length).trim() };
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const showValue = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value);

function parseArgs(raw: unknown): { args: ArgumentView[] | null; rawArgs: string } {
  if (typeof raw !== 'string') {
    const record = asRecord(raw);
    return {
      args: record
        ? Object.entries(record).map(([name, value]) => ({ name, value: showValue(value) }))
        : null,
      rawArgs: raw === undefined ? '' : JSON.stringify(raw),
    };
  }
  try {
    const record = asRecord(JSON.parse(raw));
    return {
      args: record
        ? Object.entries(record).map(([name, value]) => ({ name, value: showValue(value) }))
        : null,
      rawArgs: raw,
    };
  } catch {
    return { args: null, rawArgs: raw };
  }
}

const numberOrNull = (value: unknown): number | null => (typeof value === 'number' ? value : null);

function usageView(usage: unknown): UsageView | null {
  const record = asRecord(usage);
  if (!record) return null;
  const details = asRecord(record.completion_tokens_details);
  return {
    prompt: numberOrNull(record.prompt_tokens),
    completion: numberOrNull(record.completion_tokens),
    reasoning: numberOrNull(details?.reasoning_tokens),
    total: numberOrNull(record.total_tokens),
  };
}

/** The parts of one reply in order: reasoning, output, and the tool calls. Entry `i` of
 *  `applied` and `results` belongs to tool call `i`. */
export function turnView(exchange: Exchange): TurnView {
  const response = exchange.response;
  let reasoning = response?.reasoning_content?.trim() || null;
  let output = response?.content ?? null;
  if (output !== null) {
    const split = splitThink(output);
    if (split.reasoning !== null && reasoning === null) reasoning = split.reasoning || null;
    output = split.reasoning !== null ? split.output : output.trim();
  }
  const rawCalls = response?.tool_calls ?? [];
  const count = Math.max(rawCalls.length, exchange.applied.length);
  const calls: ToolCallView[] = [];
  for (let i = 0; i < count; i++) {
    const call = asRecord(rawCalls[i]);
    const fn = asRecord(call?.function);
    const entry = exchange.applied[i] ?? null;
    calls.push({
      id: typeof call?.id === 'string' ? call.id : null,
      name: typeof fn?.name === 'string' ? fn.name : (entry?.tool ?? 'unknown'),
      ...parseArgs(fn?.arguments),
      entry,
      result: exchange.results?.[i] ?? null,
    });
  }
  return {
    reasoning,
    output: output || null,
    calls,
    usage: usageView(response?.usage),
  };
}

export interface SentPart {
  role: string;
  /** For a tool message: the call that the result belongs to. */
  toolCallId: string | null;
  kind: 'text' | 'image';
  text: string;
}

/** The messages of one request as text parts, in order. An image part has its marker as text. */
export function sentParts(messages: unknown[]): SentPart[] {
  const parts: SentPart[] = [];
  for (const raw of messages) {
    const message = asRecord(raw);
    if (!message) continue;
    const role = typeof message.role === 'string' ? message.role : 'unknown';
    const toolCallId = typeof message.tool_call_id === 'string' ? message.tool_call_id : null;
    const content = message.content;
    if (typeof content === 'string') {
      parts.push({ role, toolCallId, kind: 'text', text: content });
    } else if (Array.isArray(content)) {
      for (const item of content) {
        const part = asRecord(item);
        if (part?.type === 'text' && typeof part.text === 'string') {
          parts.push({ role, toolCallId, kind: 'text', text: part.text });
        } else if (part?.type === 'image_url') {
          const url = asRecord(part.image_url)?.url;
          parts.push({
            role,
            toolCallId,
            kind: 'image',
            text: typeof url === 'string' ? url : '[image]',
          });
        }
      }
    }
  }
  return parts;
}

export function pillLabel(entry: AppliedEntry, withOutcome = true): string {
  const outcome = withOutcome ? ` (${entry.outcome})` : '';
  if (entry.tool === 'get_tag') return `Look up: ${entry.tag ?? '?'}${outcome}`;
  if (entry.tool === 'recommend_tag') return `New tag: ${entry.tag ?? '?'}${outcome}`;
  const name = entry.tag ?? 'Unknown tag';
  const type = entry.valueType && entry.valueType !== 'text' ? ` [${entry.valueType}]` : '';
  const value = entry.value !== null ? `: ${entry.value}${type}` : '';
  const mark = entry.unsure ? '? ' : '';
  return `${mark}${name}${value}${outcome}`;
}

export function entryTitle(entry: AppliedEntry): string {
  const parts = [
    entry.unsure ? 'The model is not sure' : '',
    entry.reason ?? '',
    entry.description ?? '',
  ];
  return parts.filter(Boolean).join('. ');
}

/** Formats a result text: a JSON result (get_tag) is indented. */
export function prettyResult(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return text;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return text;
  }
}
