import { readFile } from 'node:fs/promises';
import * as Path from 'node:path';
import sharp from 'sharp';
import type { Job, JobCallbacks, JobModule, JobStatus } from '../services/jobManager.ts';
import type { Db } from '../db/index.ts';
import * as fileOps from '../db/file_operations.ts';
import * as libOps from '../db/library_operations.ts';
import * as taggingOps from '../db/tagging_operations.ts';
import { getLlmSettings, type LlmSettings } from '../db/settings_operations.ts';
import { ConflictError, NotFoundError, ValidationError } from '../db/errors.ts';
import type { LlmClient } from '../services/llmClient.ts';
import { findContent } from '../routes/content.ts';
import { MAX_IMAGE_SOURCE_BYTES } from '../services/previews/image.ts';
import { isPositiveInt } from '../routes/util.ts';
import { DbSelectionWalker } from './dbSelection.ts';
import { parseSelection, type JobSelection, type SelectionSupport } from './selection.ts';

/** The tools that a run can give to the model. */
export const TOOL_NAMES = ['add_tag', 'get_tag', 'recommend_tag'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type LlmTagOptions = {
  tagId: number;
  tagName?: string; //Presentation only: name of tagId, for the jobs UI
  hint?: string; //Per-tag instruction for the model
  /** Also gives the model each descendant of the tag, with the same hint. A category tag of
   *  the expansion is not given. */
  recursive?: boolean;
};

export type LlmOptions = {
  libraryId: number;
  selection: JobSelection;
  prompt: string;
  tools: ToolName[];
  tags: LlmTagOptions[];
  maxImageSize?: number;
  /** The most requests for one file. With 1, the job does not send tool results back. */
  maxTurns: number;
  /** A description for a tool, in place of the default in DEFAULT_TOOL_DESCRIPTIONS. */
  toolDescriptions?: Partial<Record<ToolName, string>>;
};

export type ValueType = 'text' | 'number' | 'tag';
const VALUE_TYPES: ValueType[] = ['text', 'number', 'tag'];

export const DEFAULT_MAX_IMAGE_SIZE = 1024;
export const MAX_PROMPT_LENGTH = 20_000;
export const MAX_HINT_LENGTH = 2_000;
export const MAX_TOOL_DESCRIPTION_LENGTH = 4_000;
export const MAX_TAGS = 50;
/** The most tags of a run, after the recursive entries expand. */
export const MAX_RESOLVED_TAGS = 200;
export const MAX_EXCHANGES = 50;
export const MAX_REVIEW_FILES = 500;
export const MAX_TEXT_LENGTH = 16_000;
export const MAX_REQUEST_ERRORS_IN_A_ROW = 3;
export const MAX_TURNS = 20;
export const MAX_RECOMMENDATIONS = 200;
export const MAX_RECOMMENDATION_FILES = 10;
export const MAX_RECOMMENDED_NAME_LENGTH = 200;
export const MAX_RECOMMENDED_DESCRIPTION_LENGTH = 4_000;
export const MAX_TAG_LOOKUP_RESULTS = 10;
export const MAX_LOOKUP_WIKI_LENGTH = 2_000;
export const MAX_LOOKUP_CHILDREN = 50;
/** The user message at the end of the last turn, when the job has more than 1 turn. It names the
 *  tools of the run that change something. */
export function finalTurnMessage(tools: readonly ToolName[]): string {
  const text = ['This is the final turn. No tool results come back after this reply.'];
  const writes = tools.filter((tool) => tool !== 'get_tag');
  if (writes.length > 0) {
    text.push(`Make all the ${writes.join(' and ')} calls that you still need now, in this reply.`);
  }
  if (tools.includes('get_tag')) text.push('A get_tag call now gives you nothing.');
  return text.join(' ');
}
export const NO_ENDPOINT_MESSAGE =
  'The LLM job needs an LLM endpoint. An admin sets it in Settings.';

const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function parseLlmOptions(raw: unknown, support: SelectionSupport): LlmOptions {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('LLM options must be an object');
  }
  const record = raw as Record<string, unknown>;
  const { libraryId, prompt, tools, tags, maxImageSize, maxTurns, toolDescriptions } = record;
  if (!isInteger(libraryId)) throw new Error('libraryId must be an integer');
  const selection = parseSelection(record, support, 'LLM');

  if (typeof prompt !== 'string' || prompt.trim() === '') {
    throw new Error('prompt must be a non-empty string');
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`prompt may hold at most ${MAX_PROMPT_LENGTH} characters`);
  }

  //A saved auto-tag job has no tool list: it used apply_tag, which is add_tag now.
  const toolList = tools === undefined ? ['add_tag'] : tools;
  if (!Array.isArray(toolList)) throw new Error('tools must be an array');
  const parsedTools: ToolName[] = [];
  for (const tool of toolList) {
    if (!TOOL_NAMES.includes(tool as ToolName)) {
      throw new Error(`tools may hold only ${TOOL_NAMES.join(', ')}`);
    }
    if (parsedTools.includes(tool as ToolName)) throw new Error('tools must not repeat a tool');
    parsedTools.push(tool as ToolName);
  }

  if (!Array.isArray(tags) || tags.length > MAX_TAGS) {
    throw new Error(`tags must be an array of at most ${MAX_TAGS} entries`);
  }
  const seen = new Set<number>();
  const parsedTags = tags.map((entry): LlmTagOptions => {
    if (typeof entry !== 'object' || entry === null) throw new Error('each tag must be an object');
    //A saved auto-tag job also has valueKind. The model now gives the value type, so it is ignored.
    const { tagId, tagName, hint, recursive } = entry as Record<string, unknown>;
    if (!isPositiveInt(tagId)) throw new Error('tagId must be a positive integer');
    if (seen.has(tagId)) throw new Error('tags must not repeat a tagId');
    seen.add(tagId);
    if (tagName !== undefined && typeof tagName !== 'string') {
      throw new Error('tagName must be a string');
    }
    if (hint !== undefined && typeof hint !== 'string') throw new Error('hint must be a string');
    if (recursive !== undefined && typeof recursive !== 'boolean') {
      throw new Error('recursive must be a boolean');
    }
    if (typeof hint === 'string' && hint.length > MAX_HINT_LENGTH) {
      throw new Error(`hint may hold at most ${MAX_HINT_LENGTH} characters`);
    }
    const cleanHint = typeof hint === 'string' ? hint.trim() : '';
    return {
      tagId,
      ...(tagName !== undefined ? { tagName } : {}),
      ...(cleanHint !== '' ? { hint: cleanHint } : {}),
      ...(recursive === true ? { recursive: true } : {}),
    };
  });
  if (
    maxImageSize !== undefined &&
    (!isInteger(maxImageSize) || maxImageSize < 256 || maxImageSize > 4096)
  ) {
    throw new Error('maxImageSize must be an integer from 256 to 4096');
  }
  //A saved job from before turns has no maxTurns: it had one turn.
  const turns = maxTurns === undefined ? 1 : maxTurns;
  if (!isInteger(turns) || turns < 1 || turns > MAX_TURNS) {
    throw new Error(`maxTurns must be an integer from 1 to ${MAX_TURNS}`);
  }
  if (parsedTools.includes('get_tag') && turns < 2) {
    throw new Error('get_tag needs maxTurns of 2 or more: its result comes back in the next turn');
  }
  const descriptions = parseToolDescriptions(toolDescriptions);
  return {
    libraryId,
    selection,
    prompt,
    tools: parsedTools,
    tags: parsedTags,
    ...(maxImageSize !== undefined ? { maxImageSize } : {}),
    maxTurns: turns,
    ...(descriptions ? { toolDescriptions: descriptions } : {}),
  };
}

/** Reads `toolDescriptions`. An empty description is dropped, so the tool uses its default. */
function parseToolDescriptions(raw: unknown): Partial<Record<ToolName, string>> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('toolDescriptions must be an object');
  }
  const result: Partial<Record<ToolName, string>> = {};
  for (const [name, text] of Object.entries(raw)) {
    if (!TOOL_NAMES.includes(name as ToolName)) {
      throw new Error(`toolDescriptions may hold only ${TOOL_NAMES.join(', ')}`);
    }
    if (typeof text !== 'string') throw new Error('each tool description must be a string');
    if (text.length > MAX_TOOL_DESCRIPTION_LENGTH) {
      throw new Error(
        `a tool description may hold at most ${MAX_TOOL_DESCRIPTION_LENGTH} characters`,
      );
    }
    const trimmed = text.trim();
    if (trimmed !== '') result[name as ToolName] = trimmed;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** A tag the model may name. `name` is unique in the job: a duplicate gets ` (#id)`.
 *  `aliases` are the other aliases of the tag; the model may use them too. */
export type TagChoice = {
  tagId: number;
  name: string;
  aliases: string[];
  hint?: string;
};

export function buildTagChoices(
  tags: { tagId: number; name: string; aliases?: string[]; hint?: string }[],
): TagChoice[] {
  const counts = new Map<string, number>();
  for (const tag of tags) counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1);
  return tags.map((tag) => ({
    ...tag,
    aliases: (tag.aliases ?? []).filter((alias) => alias !== tag.name),
    name: (counts.get(tag.name) ?? 0) > 1 ? `${tag.name} (#${tag.tagId})` : tag.name,
  }));
}

/** A tag of the run, before buildTagChoices makes the names unique. */
export type RunTag = { tagId: number; name: string; aliases: string[]; hint?: string };

/**
 * Turns the tag entries into the tags of the run. An entry without `recursive` gives its tag
 * (a category too, as before). A recursive entry gives the tag and each of its descendants, but
 * no category tag. The entries without `recursive` come first, so their hint wins when a
 * recursive entry also has the tag. Throws a NotFoundError for a tag of another library and a
 * ValidationError for more than MAX_RESOLVED_TAGS tags. Keep `expandLlmTags`
 * (client `lib/jobs/llm/tags.ts`) in step with it.
 */
export function resolveRunTags(db: Db, libraryId: number, entries: LlmTagOptions[]): RunTag[] {
  const descendants = db.prepare(
    `SELECT t.tag_id AS tagId, t.is_category AS isCategory
     FROM tag_ancestors ta
     JOIN tags t ON t.tag_id = ta.descendant_id
     LEFT JOIN aliases a ON a.tag_id = t.tag_id AND a.is_primary = 1
     WHERE ta.ancestor_id = ? AND t.library_id = ?
     ORDER BY ta.descendant_id != ta.ancestor_id, a.text COLLATE NOCASE, t.tag_id`,
  );
  const ordered = [
    ...entries.filter((entry) => !entry.recursive),
    ...entries.filter((entry) => entry.recursive),
  ];
  const tags: RunTag[] = [];
  const added = new Set<number>();
  const add = (tagId: number, hint: string | undefined, fallbackName?: string) => {
    if (added.has(tagId)) return;
    added.add(tagId);
    const aliases = taggingOps.getTagAliases(db, tagId, libraryId);
    const primary = aliases.find((alias) => alias.is_primary) ?? aliases[0];
    tags.push({
      tagId,
      name: primary?.text ?? fallbackName ?? `tag ${tagId}`,
      aliases: aliases.map((alias) => alias.text),
      ...(hint !== undefined ? { hint } : {}),
    });
  };
  for (const entry of ordered) {
    taggingOps.requireTagInLibrary(db, entry.tagId, libraryId);
    if (!entry.recursive) {
      add(entry.tagId, entry.hint, entry.tagName);
      continue;
    }
    const rows = descendants.all(entry.tagId, libraryId) as { tagId: number; isCategory: number }[];
    for (const row of rows) {
      if (row.isCategory !== 1) add(row.tagId, entry.hint, entry.tagName);
    }
  }
  if (tags.length > MAX_RESOLVED_TAGS) {
    throw new ValidationError(
      `The tags expand to ${tags.length} tags. A run may have at most ${MAX_RESOLVED_TAGS}.`,
    );
  }
  return tags;
}

export type TagResolver = (text: string) => { choice: TagChoice } | { error: string };

/** Finds the tags of the library that a text names. An exact match first, else a match that
 *  ignores case. */
export type LibraryTagFinder = (text: string) => TagChoice[];

/** Finds the tag that a name or an alias names. The tags of the run come first: an exact
 *  match, then a match that ignores case. Else `findInLibrary` looks in the whole library. A
 *  text that names two tags is ambiguous. */
export function buildTagResolver(
  choices: TagChoice[],
  findInLibrary?: LibraryTagFinder,
): TagResolver {
  const exact = new Map<string, Set<TagChoice>>();
  const folded = new Map<string, Set<TagChoice>>();
  const add = (map: Map<string, Set<TagChoice>>, key: string, choice: TagChoice) => {
    const set = map.get(key) ?? new Set<TagChoice>();
    set.add(choice);
    map.set(key, set);
  };
  for (const choice of choices) {
    for (const text of [choice.name, ...choice.aliases]) {
      add(exact, text, choice);
      add(folded, text.toLowerCase(), choice);
    }
  }
  return (text) => {
    const trimmed = text.trim();
    const listed = exact.get(trimmed) ?? folded.get(trimmed.toLowerCase());
    const matches = listed ? [...listed] : (findInLibrary?.(trimmed) ?? []);
    if (matches.length === 0) return { error: 'No tag in the library has this name or alias' };
    if (matches.length > 1) return { error: `"${trimmed}" names more than one tag` };
    return { choice: matches[0]! };
  };
}

/** A LibraryTagFinder that reads the aliases of one library. */
export function libraryTagFinder(db: Db, libraryId: number): LibraryTagFinder {
  const find = db.prepare(
    `SELECT DISTINCT a.tag_id, p.text AS name FROM aliases a
     LEFT JOIN aliases p ON p.tag_id = a.tag_id AND p.is_primary = 1
     WHERE a.library_id = ? AND a.text = ?
     ORDER BY a.tag_id LIMIT 10`,
  );
  const findFolded = db.prepare(
    `SELECT DISTINCT a.tag_id, p.text AS name FROM aliases a
     LEFT JOIN aliases p ON p.tag_id = a.tag_id AND p.is_primary = 1
     WHERE a.library_id = ? AND a.text = ? COLLATE NOCASE
     ORDER BY a.tag_id LIMIT 10`,
  );
  return (text) => {
    type Row = { tag_id: number; name: string | null };
    let rows = find.all(libraryId, text) as Row[];
    if (rows.length === 0) rows = findFolded.all(libraryId, text) as Row[];
    return rows.map((row) => ({
      tagId: row.tag_id,
      name: row.name ?? `tag ${row.tag_id}`,
      aliases: [],
    }));
  };
}

export type ToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

/** The description of each tool when the options give none. */
export const DEFAULT_TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  add_tag:
    'Add one tag of the library to the file, with an optional value. The tag can be any tag ' +
    'of the library, not only a tag of your list. Call this function one time for each tag ' +
    'that applies, and one time for each value. Adding a tag that is already on the file ' +
    'changes nothing. Each call with a value adds that value again.',
  get_tag:
    'Find a tag of the library by its name or by one of its aliases. The result comes back ' +
    'in the next turn. It gives the tag name, its aliases, its parents, its children, its ' +
    'relationships to other tags with their values, and its wiki text. The library can have ' +
    'tags that are not in your list. You can add them with add_tag.',
  recommend_tag:
    'Recommend a new tag for the library. Use it when the file shows something important ' +
    'that no tag in the library covers. This function does not add a tag: a person reads ' +
    'the recommendation and can import it as a new tag. Do not recommend a tag that ' +
    'exists. In the description, you can mention other tags with the [[tag name]] format, ' +
    'for example "A breed of [[dog]] with short legs." Each mention links the new tag to ' +
    'that tag.',
};

export function buildAddTagTool(description = DEFAULT_TOOL_DESCRIPTIONS.add_tag): ToolDefinition {
  return {
    type: 'function',
    function: {
      name: 'add_tag',
      description,
      parameters: {
        type: 'object',
        properties: {
          tag: {
            type: 'string',
            description: 'The name of a tag of the library, or one of its aliases.',
          },
          value: {
            type: 'string',
            description: 'An optional value for the tag. Give it only when the tag needs a value.',
          },
          value_type: {
            type: 'string',
            enum: VALUE_TYPES,
            description:
              'The type of the value: text, number, or tag (the value is the name of another ' +
              'tag of the library). The default is text.',
          },
          unsure: {
            type: 'boolean',
            description:
              'Set to true when you are not sure that the tag or the value is correct. ' +
              'A person then checks it.',
          },
        },
        required: ['tag'],
      },
    },
  };
}

export function buildGetTagTool(description = DEFAULT_TOOL_DESCRIPTIONS.get_tag): ToolDefinition {
  return {
    type: 'function',
    function: {
      name: 'get_tag',
      description,
      parameters: {
        type: 'object',
        properties: {
          alias: {
            type: 'string',
            description:
              'The name or alias of the tag. Case is ignored when no exact match exists.',
          },
        },
        required: ['alias'],
      },
    },
  };
}

export function buildRecommendTagTool(
  description = DEFAULT_TOOL_DESCRIPTIONS.recommend_tag,
): ToolDefinition {
  return {
    type: 'function',
    function: {
      name: 'recommend_tag',
      description,
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'The name of the new tag.',
          },
          description: {
            type: 'string',
            description:
              'What the tag means and when to use it, in markdown. It becomes the wiki of the ' +
              'tag. Mention other tags as [[tag name]].',
          },
        },
        required: ['name', 'description'],
      },
    },
  };
}

/** The definitions of the tools, in the order of `tools`. A tool with no entry in
 *  `descriptions` gets its default description. */
export function buildToolDefinitions(
  tools: readonly ToolName[],
  descriptions: Partial<Record<ToolName, string>> = {},
): ToolDefinition[] {
  return tools.map((tool) => {
    const description = descriptions[tool] ?? DEFAULT_TOOL_DESCRIPTIONS[tool];
    switch (tool) {
      case 'add_tag':
        return buildAddTagTool(description);
      case 'get_tag':
        return buildGetTagTool(description);
      case 'recommend_tag':
        return buildRecommendTagTool(description);
    }
  });
}

export type FileMetadata = {
  path: string;
  name: string;
  extension: string | null;
  sizeBytes: number | null;
  created: string | null;
  modified: string | null;
  width: number | null;
  height: number | null;
  format: string | null;
  appliedTags: { tag: string; values?: (string | number)[] }[];
};

export function describeAppliedTags(
  instances: taggingOps.FileInstance[],
): FileMetadata['appliedTags'] {
  const names = new Map(instances.map((i) => [i.tagId, i.name ?? `tag ${i.tagId}`]));
  return instances.map((instance) => {
    const values: (string | number)[] = [];
    for (const value of instance.values) {
      if (value.kind === 'text') values.push(value.text);
      else if (value.kind === 'number') values.push(value.number);
      else if (value.kind === 'tag')
        values.push(names.get(value.refTagId) ?? `tag ${value.refTagId}`);
    }
    return {
      tag: instance.name ?? `tag ${instance.tagId}`,
      ...(values.length > 0 ? { values } : {}),
    };
  });
}

/** The tag part of the first message: the data that get_tag gives for each tag of the run
 *  (`details`, in the same order as `choices`), with the hint of the tag. It is the same for
 *  each file, and it comes before the file part, so an endpoint with a prompt cache can use the
 *  cache. Empty when the run has no tags. */
export function buildTagText(choices: TagChoice[], details: TagLookup[]): string {
  if (choices.length === 0) return '';
  const tags = choices.map((choice, index) => ({
    ...details[index],
    ...(choice.hint ? { hint: choice.hint } : {}),
  }));
  return ['Tags you can use:', JSON.stringify({ tags }, null, 2)].join('\n');
}

/** The file part of the first message. */
export function buildUserText(metadata: FileMetadata): string {
  return ['File metadata:', JSON.stringify(metadata, null, 2)].join('\n');
}

export type ParsedValue =
  | { type: 'text'; text: string }
  | { type: 'number'; number: number }
  | { type: 'tag'; ref: TagChoice };

export type ParsedToolCall =
  | {
      ok: true;
      tool: 'add_tag';
      choice: TagChoice;
      value: ParsedValue | null;
      valueText: string | null;
      unsure: boolean;
    }
  | { ok: true; tool: 'get_tag'; alias: string }
  | { ok: true; tool: 'recommend_tag'; name: string; description: string }
  | {
      ok: false;
      tool: string | null;
      tag: string | null;
      value: string | null;
      valueType: ValueType | null;
      unsure: boolean;
      reason: string;
    };

type Failed = Extract<ParsedToolCall, { ok: false }>;
type AddTagCall = Extract<ParsedToolCall, { tool: 'add_tag' }>;

const failed = (reason: string, extra: Partial<Failed> = {}): Failed => ({
  ok: false,
  tool: null,
  tag: null,
  value: null,
  valueType: null,
  unsure: false,
  reason,
  ...extra,
});

function parseAddTag(args: Record<string, unknown>, resolve: TagResolver): ParsedToolCall {
  const { tag, value, value_type, unsure } = args;
  const valueText =
    typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : null;
  const hasValue = valueText !== null && valueText !== '';
  const isUnsure = unsure === true || unsure === 'true';
  const base: Partial<Failed> = {
    tool: 'add_tag',
    tag: typeof tag === 'string' ? tag : null,
    value: hasValue ? valueText : null,
    unsure: isUnsure,
  };
  if (typeof tag !== 'string') return failed('The tag is missing', base);
  if (value_type !== undefined && value_type !== null && value_type !== '') {
    if (!VALUE_TYPES.includes(value_type as ValueType)) {
      return failed("value_type must be 'text', 'number', or 'tag'", base);
    }
  }
  const resolved = resolve(tag);
  if ('error' in resolved) return failed(resolved.error, base);
  const ok = { ok: true as const, tool: 'add_tag' as const, choice: resolved.choice };
  if (!hasValue) return { ...ok, value: null, valueText: null, unsure: isUnsure };

  const type: ValueType = VALUE_TYPES.includes(value_type as ValueType)
    ? (value_type as ValueType)
    : typeof value === 'number'
      ? 'number'
      : 'text';
  const withType = { ...base, valueType: type };
  let parsed: ParsedValue;
  if (type === 'number') {
    const number = Number(valueText);
    if (!Number.isFinite(number)) return failed('The value is not a number', withType);
    parsed = { type, number };
  } else if (type === 'tag') {
    const ref = resolve(valueText);
    if ('error' in ref) return failed(`The value tag: ${ref.error.toLowerCase()}`, withType);
    parsed = { type, ref: ref.choice };
  } else {
    parsed = { type, text: valueText };
  }
  return { ...ok, value: parsed, valueText, unsure: isUnsure };
}

function parseGetTag(args: Record<string, unknown>): ParsedToolCall {
  const { alias } = args;
  const text = typeof alias === 'string' ? alias.trim() : '';
  if (text === '') return failed('The alias is missing', { tool: 'get_tag' });
  return { ok: true, tool: 'get_tag', alias: text };
}

function parseRecommendTag(args: Record<string, unknown>): ParsedToolCall {
  const { name, description } = args;
  const text = typeof name === 'string' ? name.trim() : '';
  const base: Partial<Failed> = { tool: 'recommend_tag', tag: text || null };
  if (text === '') return failed('The name is missing', base);
  if (text === '*') return failed('The name "*" is reserved', base);
  if (text.length > MAX_RECOMMENDED_NAME_LENGTH) {
    return failed(`The name may hold at most ${MAX_RECOMMENDED_NAME_LENGTH} characters`, base);
  }
  if (typeof description !== 'string' || description.trim() === '') {
    return failed('The description is missing', base);
  }
  if (description.length > MAX_RECOMMENDED_DESCRIPTION_LENGTH) {
    return failed(
      `The description may hold at most ${MAX_RECOMMENDED_DESCRIPTION_LENGTH} characters`,
      base,
    );
  }
  return { ok: true, tool: 'recommend_tag', name: text, description: description.trim() };
}

/** Reads the tool calls of one model reply. A call that is not usable gets a reason. Only the
 *  tools of the run are accepted. The result has one entry for each call, in the same order. */
export function parseToolCalls(
  toolCalls: unknown,
  tools: ToolName[],
  choices: TagChoice[],
  findInLibrary?: LibraryTagFinder,
): ParsedToolCall[] {
  if (!Array.isArray(toolCalls)) return [];
  const resolve = buildTagResolver(choices, findInLibrary);
  return toolCalls.map((call): ParsedToolCall => {
    const fn = (call as { function?: { name?: unknown; arguments?: unknown } } | null)?.function;
    const name = typeof fn?.name === 'string' ? fn.name : '';
    if (!fn || !tools.includes(name as ToolName)) {
      return failed(`Unknown tool "${name}"`, { tool: name || null });
    }
    let args: unknown = fn.arguments;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        return failed('Arguments are not valid JSON', { tool: name });
      }
    }
    if (typeof args !== 'object' || args === null) {
      return failed('Arguments are not an object', { tool: name });
    }
    const record = args as Record<string, unknown>;
    switch (name as ToolName) {
      case 'add_tag':
        return parseAddTag(record, resolve);
      case 'get_tag':
        return parseGetTag(record);
      case 'recommend_tag':
        return parseRecommendTag(record);
    }
  });
}

export type AppliedOutcome = 'applied' | 'duplicate' | 'invalid' | 'found' | 'recommended';

export type AppliedEntry = {
  tool: string | null;
  /** add_tag: the tag. get_tag: the alias. recommend_tag: the name of the new tag. */
  tag: string | null;
  value: string | null;
  valueType: ValueType | null;
  unsure: boolean;
  outcome: AppliedOutcome;
  reason?: string;
  /** recommend_tag only. */
  description?: string;
  /** get_tag only: the JSON that the model gets back. */
  result?: string;
};

export type ApplyTotals = {
  tagsApplied: number;
  valuesApplied: number;
  invalidToolCalls: number;
  unsureApplications: number;
  tagLookups: number;
};

/** One relationship of a tag to another tag, with its values. A parent is in `parents`, not
 *  here. */
export type TagLookupRelation = {
  tag: string;
  /** The text, number, and tag values of the relationship. A tag value is the tag name. */
  values?: (string | number)[];
  /** True when the tag is a component of the other tag. */
  component?: boolean;
};

/** One tag that get_tag returns to the model. The job also puts one for each tag of the run
 *  in the first message. */
export type TagLookup = {
  name: string;
  aliases: string[];
  isCategory: boolean;
  parents: string[];
  children: string[];
  /** The number of children that are not in `children`, when the list is cut. */
  moreChildren?: number;
  relationships: TagLookupRelation[];
  wiki: string;
  fileCount: number;
  /** The text to give to add_tag. It is the name, or the name with the tag id when two tags
   *  of the run have the same name. */
  addTagName: string;
};

/** Describes one tag of the library for the model. */
export function describeTag(
  db: Db,
  libraryId: number,
  tagId: number,
  choices: TagChoice[],
): TagLookup {
  const detail = taggingOps.getTagDetail(db, tagId, libraryId);
  const primary = detail.aliases.find((a) => a.is_primary) ?? detail.aliases[0];
  const wiki = detail.tag.wiki_text;
  const nameOf = (id: number, name?: string | null) => name ?? detail.tags[id]?.name ?? `tag ${id}`;
  const relationships: TagLookupRelation[] = [];
  for (const instance of detail.instances) {
    const values: (string | number)[] = [];
    let component = false;
    let other = instance.values.length === 0;
    for (const value of instance.values) {
      if (value.kind === 'text') values.push(value.text);
      else if (value.kind === 'number') values.push(value.number);
      else if (value.kind === 'tag') values.push(nameOf(value.refTagId));
      else if (value.kind === 'component') component = true;
      if (value.kind !== 'parent') other = true;
    }
    if (!other) continue;
    relationships.push({
      tag: nameOf(instance.tagId, instance.name),
      ...(values.length > 0 ? { values } : {}),
      ...(component ? { component: true } : {}),
    });
  }
  const children = detail.children.map((c) => nameOf(c.tagId, c.name));
  const byId = new Map(choices.map((choice) => [choice.tagId, choice]));
  const name = primary?.text ?? `tag ${tagId}`;
  return {
    name,
    aliases: detail.aliases.filter((a) => a !== primary).map((a) => a.text),
    isCategory: detail.tag.is_category === 1,
    parents: detail.parents.map((p) => nameOf(p.tagId, p.name)),
    children: children.slice(0, MAX_LOOKUP_CHILDREN),
    ...(children.length > MAX_LOOKUP_CHILDREN
      ? { moreChildren: children.length - MAX_LOOKUP_CHILDREN }
      : {}),
    relationships,
    wiki:
      wiki.length > MAX_LOOKUP_WIKI_LENGTH ? `${wiki.slice(0, MAX_LOOKUP_WIKI_LENGTH)}...` : wiki,
    fileCount: detail.tag.file_count,
    addTagName: byId.get(tagId)?.name ?? name,
  };
}

/** Finds the tags of the library with this alias: an exact match first, else a match that
 *  ignores case. */
export function lookupTags(
  db: Db,
  libraryId: number,
  alias: string,
  choices: TagChoice[],
): TagLookup[] {
  const find = (collate: string) =>
    db
      .prepare(
        `SELECT DISTINCT tag_id FROM aliases WHERE library_id = ? AND text = ? ${collate}
         ORDER BY tag_id LIMIT ?`,
      )
      .all(libraryId, alias, MAX_TAG_LOOKUP_RESULTS) as { tag_id: number }[];
  let rows = find('');
  if (rows.length === 0) rows = find('COLLATE NOCASE');
  return rows.map(({ tag_id }) => describeTag(db, libraryId, tag_id, choices));
}

function tagNameExists(db: Db, libraryId: number, name: string): boolean {
  return (
    db
      .prepare(`SELECT 1 FROM aliases WHERE library_id = ? AND text = ? COLLATE NOCASE LIMIT 1`)
      .get(libraryId, name) !== undefined
  );
}

/** The text that the model gets back for one entry, in the next turn. */
function toolResultText(entry: AppliedEntry): string {
  switch (entry.outcome) {
    case 'applied':
      return entry.value === null ? 'The tag was added.' : 'The tag and the value were added.';
    case 'duplicate':
      return entry.reason ?? 'Nothing changed.';
    case 'recommended':
      return 'The recommendation was recorded. A person reviews it.';
    case 'found':
      return entry.result ?? '';
    case 'invalid':
      return `Error: ${entry.reason ?? 'the call is not valid'}`;
  }
}

/** Writes the calls for one file in one transaction. Adding a tag is idempotent; each value
 *  is added again, so two calls with the same value give two values. get_tag and
 *  recommend_tag change nothing in the database. `results` has the text for the model, one
 *  for each call. */
export function applyToolCalls(
  db: Db,
  libraryId: number,
  fileId: number,
  calls: ParsedToolCall[],
  choices: TagChoice[] = [],
): { applied: AppliedEntry[]; totals: ApplyTotals; results: string[] } {
  const totals: ApplyTotals = {
    tagsApplied: 0,
    valuesApplied: 0,
    invalidToolCalls: 0,
    unsureApplications: 0,
    tagLookups: 0,
  };
  const applied: AppliedEntry[] = [];
  const results: string[] = [];

  const applyOne = (call: AddTagCall): AppliedEntry => {
    const { choice, value } = call;
    const entry: AppliedEntry = {
      tool: call.tool,
      tag: choice.name,
      value: value?.type === 'tag' ? value.ref.name : call.valueText,
      valueType: value?.type ?? null,
      unsure: call.unsure,
      outcome: 'applied',
    };
    const hadTag =
      taggingOps
        .getFileInstances(db, [fileId], libraryId)
        .get(fileId)
        ?.some((i) => i.tagId === choice.tagId) ?? false;
    taggingOps.tagFile(db, fileId, choice.tagId, libraryId);
    if (!hadTag) totals.tagsApplied++;

    if (value === null) {
      return hadTag
        ? { ...entry, outcome: 'duplicate', reason: 'The tag is already on the file' }
        : entry;
    }
    if (value.type === 'text') {
      taggingOps.createTextFileValue(db, fileId, choice.tagId, value.text, libraryId);
    } else if (value.type === 'number') {
      taggingOps.createNumberFileValue(db, fileId, choice.tagId, value.number, libraryId);
    } else {
      taggingOps.createRefFileValue(db, fileId, choice.tagId, value.ref.tagId, libraryId);
    }
    totals.valuesApplied++;
    return entry;
  };

  const plain = { value: null, valueType: null, unsure: false } as const;

  const handle = (call: ParsedToolCall): AppliedEntry => {
    if (!call.ok) {
      return {
        tool: call.tool,
        tag: call.tag,
        value: call.value,
        valueType: call.valueType,
        unsure: call.unsure,
        outcome: 'invalid',
        reason: call.reason,
      };
    }
    if (call.tool === 'get_tag') {
      totals.tagLookups++;
      const found = lookupTags(db, libraryId, call.alias, choices);
      if (found.length === 0) {
        return {
          tool: call.tool,
          tag: call.alias,
          ...plain,
          outcome: 'invalid',
          reason: 'No tag in the library has this name or alias',
        };
      }
      return {
        tool: call.tool,
        tag: call.alias,
        ...plain,
        outcome: 'found',
        result: JSON.stringify({ tags: found }),
      };
    }
    if (call.tool === 'recommend_tag') {
      const entry = { tool: call.tool, tag: call.name, ...plain, description: call.description };
      if (tagNameExists(db, libraryId, call.name)) {
        return {
          ...entry,
          outcome: 'duplicate',
          reason: 'A tag with this name or alias exists in the library',
        };
      }
      return { ...entry, outcome: 'recommended' };
    }
    try {
      const entry = db.transaction(() => applyOne(call))();
      if (entry.unsure) totals.unsureApplications++;
      return entry;
    } catch (error) {
      if (
        !(error instanceof ValidationError) &&
        !(error instanceof ConflictError) &&
        !(error instanceof NotFoundError)
      ) {
        throw error;
      }
      return {
        tool: call.tool,
        tag: call.choice.name,
        value: call.valueText,
        valueType: call.value?.type ?? null,
        unsure: call.unsure,
        outcome: 'invalid',
        reason: error.message,
      };
    }
  };

  db.transaction(() => {
    for (const call of calls) {
      const entry = handle(call);
      if (entry.outcome === 'invalid') totals.invalidToolCalls++;
      applied.push(entry);
      results.push(toolResultText(entry));
    }
  })();
  return { applied, totals, results };
}

export type LoadedImage = {
  jpeg: Buffer;
  width: number; //Size of the resized image that the model gets
  height: number;
  sourceWidth: number | null;
  sourceHeight: number | null;
  sourceFormat: string | null;
};

/** Reads and resizes one file. Returns null when the file has no readable copy in the library
 *  or is too large. Throws when sharp cannot decode the bytes. */
export type ImageLoader = (
  db: Db,
  fileId: number,
  libraryId: number,
  maxImageSize: number,
) => Promise<LoadedImage | null>;

export const loadResizedImage: ImageLoader = async (db, fileId, libraryId, maxImageSize) => {
  const location = await findContent(db, { fileId }, [libraryId]);
  if (!location || location.size > MAX_IMAGE_SOURCE_BYTES) return null;
  const buffer = await readFile(location.fullPath);
  const source = await sharp(buffer).metadata();
  const { data, info } = await sharp(buffer)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: maxImageSize, height: maxImageSize, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return {
    jpeg: data,
    width: info.width,
    height: info.height,
    sourceWidth: source.width ?? null,
    sourceHeight: source.height ?? null,
    sourceFormat: source.format ?? null,
  };
};

export default class LlmModule implements JobModule<LlmOptions> {
  name = 'llm';
  selection: SelectionSupport = { directories: true, files: true, source: 'database' };
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  constructor({
    llmClient,
    loadImage = loadResizedImage,
  }: {
    llmClient: LlmClient;
    loadImage?: ImageLoader;
  }) {
    this.llmClient = llmClient;
    this.loadImage = loadImage;
  }

  parseOptions(raw: unknown): LlmOptions {
    return parseLlmOptions(raw, this.selection);
  }

  createJob(options: LlmOptions, db: Db, callbacks: JobCallbacks) {
    const settings = getLlmSettings(db);
    if (settings.baseUrl === '' || settings.model === '') {
      throw new ValidationError(NO_ENDPOINT_MESSAGE);
    }
    return new LlmJob(options, db, callbacks, {
      settings,
      llmClient: this.llmClient,
      loadImage: this.loadImage,
    }) as Job;
  }
}

type Exchange = {
  fileId: number;
  path: string;
  /** 1 for the first request of the file. A later turn logs only its new messages. */
  turn: number;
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
  /** The tool result text for each entry of `applied`, in order. The next turn sends it to the
   *  model; after the last turn the job does not send it. */
  results?: string[];
  note?: string;
};

/** A file with at least one tag or value that the model marked as unsure. */
type ReviewFile = {
  fileId: number;
  path: string;
  entries: AppliedEntry[];
};

/** A new tag that the model recommends. The same name (case ignored) from more files adds to
 *  `count` and to `files` (the first MAX_RECOMMENDATION_FILES). The first description stays. */
type Recommendation = {
  name: string;
  description: string;
  count: number;
  files: { fileId: number; path: string }[];
};

type Counters = {
  state: string;
  message: string;
  imagesSent: number;
  requestsSent: number;
  filesTagged: number;
  tagsApplied: number;
  valuesApplied: number;
  unsureApplications: number;
  filesToReview: number;
  tagsRecommended: number;
  tagLookups: number;
  invalidToolCalls: number;
  turnLimitReached: number;
  requestErrors: number;
  filesProcessed: number; //Files whose processing ended, for any reason
  skippedNotImage: number;
  unreadableImages: number;
  filesNotInLibrary: number;
  entriesIgnored: number;
  promptTokens: number;
  completionTokens: number;
};

const cap = (text: string): string =>
  text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}... [cut]` : text;

const isoDate = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

class LlmJob implements Job {
  private db: Db;
  private options: LlmOptions;
  private callbacks: JobCallbacks;
  private settings: LlmSettings;
  private llmClient: LlmClient;
  private loadImage: ImageLoader;

  private walker: DbSelectionWalker;
  private choices: TagChoice[];
  /** The tags of the run with their get_tag data, read one time when the job is created. */
  private tagText: string;
  private tools: ToolDefinition[];
  private findInLibrary: LibraryTagFinder;
  private seen = new Set<number>();
  private taggedFiles = new Set<number>();
  private exchanges: Exchange[] = [];
  private review: ReviewFile[] = [];
  private recommendations = new Map<string, Recommendation>();
  private recommendedNames = new Set<string>();
  private controller = new AbortController();
  private finished = false;
  private errorsInARow = 0;
  private walkerDone = false;
  private inFlight = 0;
  private parked = false;
  private concurrency: number;

  private counters: Counters = {
    state: 'running',
    message: 'running...',
    imagesSent: 0,
    requestsSent: 0,
    filesTagged: 0,
    tagsApplied: 0,
    valuesApplied: 0,
    unsureApplications: 0,
    filesToReview: 0,
    tagsRecommended: 0,
    tagLookups: 0,
    invalidToolCalls: 0,
    turnLimitReached: 0,
    requestErrors: 0,
    filesProcessed: 0,
    skippedNotImage: 0,
    unreadableImages: 0,
    filesNotInLibrary: 0,
    entriesIgnored: 0,
    promptTokens: 0,
    completionTokens: 0,
  };

  constructor(
    options: LlmOptions,
    db: Db,
    callbacks: JobCallbacks,
    deps: { settings: LlmSettings; llmClient: LlmClient; loadImage: ImageLoader },
  ) {
    this.db = db;
    this.options = options;
    this.callbacks = callbacks;
    this.settings = deps.settings;
    this.llmClient = deps.llmClient;
    this.loadImage = deps.loadImage;
    this.concurrency = Math.max(1, deps.settings.maxConcurrentRequests);

    const record = libOps.getLibraryById(db, options.libraryId);
    if (!record) throw new Error('Library not found');
    //Resolving the tags now fails job creation (400) instead of failing mid-run.
    this.choices = buildTagChoices(resolveRunTags(db, options.libraryId, options.tags));
    this.tagText = buildTagText(
      this.choices,
      this.choices.map((choice) => describeTag(db, options.libraryId, choice.tagId, this.choices)),
    );
    this.tools = buildToolDefinitions(options.tools, options.toolDescriptions);
    this.findInLibrary = libraryTagFinder(db, options.libraryId);
    this.walker = new DbSelectionWalker({
      db,
      libraryId: options.libraryId,
      selection: options.selection,
    });
  }

  /**
   * Takes at most one walker step, then starts its request without waiting for the reply.
   * Up to `settings.maxConcurrentRequests` requests run at the same time. When that many run,
   * the next step waits until one of them ends.
   */
  execute() {
    if (this.finished) return;
    if (!this.walkerDone) {
      let step: ReturnType<DbSelectionWalker['step']>;
      try {
        step = this.walker.step();
      } catch (error) {
        this.fail(error);
        return;
      }
      if (step.done) this.walkerDone = true;
      //The image comes from the file's shown location (`findContent` by file id).
      //The tags go to entry.fileId.
      else if (step.entry) this.start(step.entry.path, step.entry.fileId);
    }
    this.advance();
  }

  halt() {
    this.finished = true;
    this.counters.state = 'halted';
    this.controller.abort();
  }

  private start(path: string, fileId: number | null) {
    this.inFlight++;
    this.processEntry(path, fileId)
      .catch((error) => this.fail(error))
      .finally(() => {
        this.inFlight--;
        this.counters.filesProcessed++;
        if (this.parked) {
          this.parked = false;
          this.advance();
        }
      });
  }

  /** Asks for the next step, completes the job, or parks until a request ends. */
  private advance() {
    if (this.finished) return;
    if (this.walkerDone) {
      if (this.inFlight > 0) {
        this.parked = true;
        return;
      }
      this.finished = true;
      this.counters.state = 'complete';
      this.counters.message = 'complete';
      this.callbacks.jobComplete();
      return;
    }
    if (this.inFlight >= this.concurrency) {
      this.parked = true;
      return;
    }
    this.callbacks.stepComplete();
  }

  private fail(error: unknown) {
    if (this.finished) return;
    this.finished = true;
    this.controller.abort();
    console.error('Error during LLM job:', error);
    this.counters.state = 'error';
    this.counters.message = error instanceof Error ? error.message : 'Error during LLM job';
    this.callbacks.jobFailed(error);
  }

  private async processEntry(path: string, knownFileId: number | null) {
    const location = fileOps.checkPathExists(this.db, path, this.options.libraryId);
    const fileId = knownFileId ?? location?.file_id ?? null;
    if (!location || fileId === null || location.missing !== 0) {
      this.counters.filesNotInLibrary++;
      return;
    }
    if (this.seen.has(fileId)) return;
    this.seen.add(fileId);

    const extension = location.extension ?? fileOps.extensionFromPath(path);
    if (fileOps.fileTypeForExtension(extension) !== 'image') {
      this.counters.skippedNotImage++;
      return;
    }

    let image: LoadedImage | null;
    try {
      image = await this.loadImage(this.db, fileId, this.options.libraryId, this.maxImageSize());
    } catch {
      image = null;
    }
    if (this.finished) return;
    if (!image) {
      this.counters.unreadableImages++;
      return;
    }

    const instances = taggingOps.getFileInstances(this.db, [fileId], this.options.libraryId);
    const metadata: FileMetadata = {
      path,
      name: Path.basename(path),
      extension,
      sizeBytes: location.size,
      created: isoDate(location.created_at),
      modified: isoDate(location.modified_at),
      width: image.sourceWidth,
      height: image.sourceHeight,
      format: image.sourceFormat,
      appliedTags: describeAppliedTags(instances.get(fileId) ?? []),
    };
    const text = buildUserText(metadata);
    const url = `data:image/jpeg;base64,${image.jpeg.toString('base64')}`;
    const marker = `[image: ${image.width}x${image.height} JPEG, ${Math.max(1, Math.round(image.jpeg.length / 1024))} KB]`;
    const tagPart = this.tagText === '' ? [] : [{ type: 'text', text: this.tagText }];
    const messages: unknown[] = [
      { role: 'system', content: this.options.prompt },
      {
        role: 'user',
        content: [...tagPart, { type: 'text', text }, { type: 'image_url', image_url: { url } }],
      },
    ];
    //The log copy has the image marker in place of the bytes.
    let logged: unknown[] = [
      { role: 'system', content: cap(this.options.prompt) },
      {
        role: 'user',
        content: [
          ...tagPart.map((part) => ({ ...part, text: cap(part.text) })),
          { type: 'text', text: cap(text) },
          { type: 'image_url', image_url: { url: marker } },
        ],
      },
    ];

    this.counters.imagesSent++;
    const fileEntries: AppliedEntry[] = [];
    try {
      for (let turn = 1; turn <= this.options.maxTurns; turn++) {
        //With more than 1 turn, the last request tells the model that no result comes back.
        //It is a user message: some chat templates accept a system message only at the start.
        if (turn === this.options.maxTurns && turn > 1) {
          const notice = { role: 'user', content: finalTurnMessage(this.options.tools) };
          messages.push(notice);
          logged = [...logged, notice];
        }
        const exchange: Exchange = {
          fileId,
          path,
          turn,
          durationMs: 0,
          request: { messages: logged },
          applied: [],
        };
        const reply = await this.send(messages, exchange);
        if (!reply) return;
        const { message, rawCalls } = reply;

        if (rawCalls.length === 0) {
          exchange.note = this.tools.length === 0 ? 'no tools in this run' : 'no tool calls';
          this.record(exchange);
          return;
        }
        const calls = parseToolCalls(
          rawCalls,
          this.options.tools,
          this.choices,
          this.findInLibrary,
        );
        const { applied, totals, results } = applyToolCalls(
          this.db,
          this.options.libraryId,
          fileId,
          calls,
          this.choices,
        );
        exchange.applied = applied;
        exchange.results = results.map(cap);
        fileEntries.push(...applied);
        this.counters.tagsApplied += totals.tagsApplied;
        this.counters.valuesApplied += totals.valuesApplied;
        this.counters.invalidToolCalls += totals.invalidToolCalls;
        this.counters.unsureApplications += totals.unsureApplications;
        this.counters.tagLookups += totals.tagLookups;
        for (const entry of applied) {
          if (entry.tool === 'add_tag' && entry.outcome !== 'invalid') this.taggedFiles.add(fileId);
          if (entry.outcome === 'recommended') this.addRecommendation(entry, fileId, path);
        }

        if (turn === this.options.maxTurns) {
          if (this.options.maxTurns > 1) {
            exchange.note = 'turn limit reached';
            this.counters.turnLimitReached++;
          }
          this.record(exchange);
          return;
        }
        this.record(exchange);

        //The next turn sends the reply and one tool result for each call.
        const ids = rawCalls.map((_, i) => `call_${turn}_${i}`);
        const assistantCalls = rawCalls.map((call, i) => {
          const c = call as { id?: unknown; type?: unknown; function?: Record<string, unknown> };
          if (typeof c.id === 'string' && c.id !== '') ids[i] = c.id;
          return { ...c, id: ids[i], type: 'function' };
        });
        const assistant = {
          role: 'assistant',
          content: typeof message.content === 'string' ? message.content : null,
          tool_calls: assistantCalls,
        };
        const toolMessages = results.map((content, i) => ({
          role: 'tool',
          tool_call_id: ids[i],
          content,
        }));
        messages.push(assistant, ...toolMessages);
        logged = toolMessages.map((m) => ({ ...m, content: cap(m.content) }));
      }
    } finally {
      const unsure = fileEntries.filter((a) => a.unsure && a.outcome !== 'invalid');
      if (unsure.length > 0 && !this.finished) this.addReview({ fileId, path, entries: unsure });
    }
  }

  /** Sends one request and logs a failed one. Returns null when the file stops here. */
  private async send(
    messages: unknown[],
    exchange: Exchange,
  ): Promise<{
    message: {
      content?: unknown;
      reasoning_content?: unknown;
      reasoning?: unknown;
      tool_calls?: unknown;
    };
    rawCalls: unknown[];
  } | null> {
    const body = {
      model: this.settings.model,
      messages,
      ...(this.tools.length > 0 ? { tools: this.tools, tool_choice: 'auto' } : {}),
    };
    this.counters.requestsSent++;
    const started = Date.now();
    let result: Awaited<ReturnType<LlmClient['chat']>>;
    try {
      result = await this.llmClient.chat(this.settings, body, this.controller.signal);
    } catch (error) {
      if (this.finished) return null;
      exchange.durationMs = Date.now() - started;
      this.requestFailed(exchange, error as Error);
      return null;
    }
    exchange.durationMs = Date.now() - started;
    if (this.finished) return null;

    const choice = (result.body as { choices?: unknown[] } | null)?.choices?.[0] as
      | {
          message?: {
            content?: unknown;
            reasoning_content?: unknown;
            reasoning?: unknown;
            tool_calls?: unknown;
          };
          finish_reason?: unknown;
        }
      | undefined;
    if (!choice || typeof choice.message !== 'object' || choice.message === null) {
      this.requestFailed(exchange, new Error('The reply has no choices'));
      return null;
    }
    this.errorsInARow = 0;

    const message = choice.message;
    //Some servers (Ollama, OpenRouter) put the reasoning in `reasoning`.
    const reasoning =
      typeof message.reasoning_content === 'string'
        ? message.reasoning_content
        : typeof message.reasoning === 'string'
          ? message.reasoning
          : null;
    const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const usage = (result.body as { usage?: unknown }).usage;
    const { prompt_tokens, completion_tokens } = (usage ?? {}) as Record<string, unknown>;
    if (typeof prompt_tokens === 'number') this.counters.promptTokens += prompt_tokens;
    if (typeof completion_tokens === 'number') this.counters.completionTokens += completion_tokens;
    exchange.response = {
      status: result.status,
      content: typeof message.content === 'string' ? cap(message.content) : null,
      ...(reasoning !== null ? { reasoning_content: cap(reasoning) } : {}),
      tool_calls: rawCalls.map((call) => {
        const c = call as { id?: unknown; type?: unknown; function?: Record<string, unknown> };
        const args = c.function?.arguments;
        return {
          ...c,
          function: {
            ...c.function,
            ...(typeof args === 'string' ? { arguments: cap(args) } : {}),
          },
        };
      }),
      finish_reason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
      usage: usage ?? null,
    };
    return { message, rawCalls };
  }

  private requestFailed(exchange: Exchange, error: Error) {
    exchange.error = error.message;
    this.record(exchange);
    this.counters.requestErrors++;
    this.errorsInARow++;
    if (this.errorsInARow >= MAX_REQUEST_ERRORS_IN_A_ROW) this.fail(error);
  }

  /** Keeps the first MAX_RECOMMENDATIONS names; `tagsRecommended` counts all of them. */
  private addRecommendation(entry: AppliedEntry, fileId: number, path: string) {
    const key = (entry.tag ?? '').toLowerCase();
    let recommendation = this.recommendations.get(key);
    if (!this.recommendedNames.has(key)) {
      this.recommendedNames.add(key);
      this.counters.tagsRecommended++;
    }
    if (!recommendation) {
      if (this.recommendations.size >= MAX_RECOMMENDATIONS) return;
      recommendation = {
        name: entry.tag ?? '',
        description: entry.description ?? '',
        count: 0,
        files: [],
      };
      this.recommendations.set(key, recommendation);
    }
    recommendation.count++;
    if (
      recommendation.files.length < MAX_RECOMMENDATION_FILES &&
      !recommendation.files.some((file) => file.fileId === fileId)
    ) {
      recommendation.files.push({ fileId, path });
    }
  }

  /** Keeps the first MAX_REVIEW_FILES files; `filesToReview` counts all of them. */
  private addReview(file: ReviewFile) {
    this.counters.filesToReview++;
    if (this.review.length < MAX_REVIEW_FILES) this.review.push(file);
  }

  private maxImageSize(): number {
    return this.options.maxImageSize ?? DEFAULT_MAX_IMAGE_SIZE;
  }

  private record(exchange: Exchange) {
    this.exchanges.push(exchange);
    if (this.exchanges.length > MAX_EXCHANGES) this.exchanges.shift();
  }

  status() {
    this.counters.entriesIgnored = this.walker.counters.ignored;
    return {
      ...this.counters,
      filesTagged: this.taggedFiles.size,
      filesNotInLibrary:
        this.counters.filesNotInLibrary +
        this.walker.counters.notInLibrary +
        this.walker.counters.missing,
      endpoint: { baseUrl: this.settings.baseUrl, model: this.settings.model },
      tools: this.tools,
      review: this.review,
      recommendations: [...this.recommendations.values()],
      exchanges: this.exchanges,
    } as unknown as JobStatus;
  }
}
