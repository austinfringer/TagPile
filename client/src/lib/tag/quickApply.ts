import type { BatchOp } from '../api';

export type QuickValue =
  | { kind: 'text'; text: string }
  | { kind: 'number'; number: number }
  | { kind: 'tag'; name: string };

export interface QuickEntry {
  name: string;
  value: QuickValue | null;
}

export type QuickContext =
  | { mode: 'tag'; from: number; partial: string }
  | {
      mode: 'value';
      from: number;
      partial: string;
      tagName: string;
      quoted: boolean;
      ref: boolean;
    };

interface Word {
  text: string;
  quoted: boolean;
  closed: boolean;
  end: number;
}

interface Term {
  start: number;
  name: Word;
  colon: boolean;
  ref: boolean;
  valueStart: number;
  value: Word | null;
  end: number;
  junk: boolean;
}

const NUMBER = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

export const isNumberText = (text: string) => NUMBER.test(text);

const isSpace = (ch: string | undefined) => ch !== undefined && /\s/.test(ch);

function readWord(text: string, start: number, stopAtColon: boolean): Word {
  let i = start;
  if (text[i] === '"') {
    i++;
    let out = '';
    while (i < text.length) {
      const ch = text[i]!;
      if (ch === '\\' && i + 1 < text.length) {
        out += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') return { text: out, quoted: true, closed: true, end: i + 1 };
      out += ch;
      i++;
    }
    return { text: out, quoted: true, closed: false, end: i };
  }
  while (i < text.length && !isSpace(text[i]) && !(stopAtColon && text[i] === ':')) i++;
  return { text: text.slice(start, i), quoted: false, closed: true, end: i };
}

function readTerm(text: string, start: number): Term {
  const name = readWord(text, start, true);
  let i = name.end;
  let colon = false;
  let ref = false;
  let value: Word | null = null;
  const valueStart = i + 1;
  if (text[i] === ':') {
    colon = true;
    i++;
    if (text[i] === '#') {
      ref = true;
      i++;
    }
    value = readWord(text, i, false);
    i = value.end;
  }
  let junk = false;
  while (i < text.length && !isSpace(text[i])) {
    junk = true;
    i++;
  }
  return { start, name, colon, ref, valueStart, value, end: i, junk };
}

function readTerms(text: string): Term[] {
  const terms: Term[] = [];
  let i = 0;
  while (i < text.length) {
    if (isSpace(text[i])) {
      i++;
      continue;
    }
    const term = readTerm(text, i);
    terms.push(term);
    i = term.end;
  }
  return terms;
}

export function parseQuickApply(text: string): { entries: QuickEntry[] } | { error: string } {
  const entries: QuickEntry[] = [];
  for (const term of readTerms(text)) {
    const words = [term.name, ...(term.value ? [term.value] : [])];
    if (words.some((word) => !word.closed)) return { error: 'A quote is not closed.' };
    if (term.junk) {
      return { error: `Put a space after “${text.slice(term.start, term.end)}”.` };
    }
    const name = term.name.text.trim();
    if (!name) return { error: 'A term has no tag name.' };
    const raw = term.value;
    let value: QuickValue | null = null;
    if (term.ref) {
      const refName = raw?.text.trim() ?? '';
      if (!refName) return { error: `“${name}:#” needs a tag name after the #.` };
      value = { kind: 'tag', name: refName };
    } else if (raw && (raw.quoted || raw.text !== '')) {
      value =
        !raw.quoted && isNumberText(raw.text)
          ? { kind: 'number', number: Number(raw.text) }
          : { kind: 'text', text: raw.text };
      if (value.kind === 'number' && !Number.isFinite(value.number)) {
        return { error: `The number of “${name}” is too large.` };
      }
      if (value.kind === 'text' && value.text.trim() === '') {
        return { error: `The text value of “${name}” is empty.` };
      }
    }
    entries.push({ name, value });
  }
  return { entries };
}

export function quickContext(beforeCaret: string): QuickContext | null {
  const terms = readTerms(beforeCaret);
  const last = terms[terms.length - 1];
  if (!last || last.end !== beforeCaret.length || last.junk) return null;
  if (!last.colon) return { mode: 'tag', from: last.start, partial: last.name.text };
  const value = last.value!;
  return {
    mode: 'value',
    from: last.valueStart,
    partial: value.text,
    tagName: last.name.text,
    quoted: value.quoted,
    ref: last.ref,
  };
}

function quote(text: string, needsQuotes: boolean): string {
  return needsQuotes ? `"${text.replace(/[\\"]/g, '\\$&')}"` : text;
}

export const quoteName = (name: string) => quote(name, name === '' || /[\s:"]/.test(name));

export function valueInsert(value: QuickValue): string {
  switch (value.kind) {
    case 'number':
      return String(value.number);
    case 'tag':
      return `#${quoteName(value.name)}`;
    case 'text': {
      const t = value.text;
      return quote(t, t === '' || /[\s"]/.test(t) || t.startsWith('#') || isNumberText(t));
    }
  }
}

export const nameKey = (name: string) => name.toLowerCase();

export function entryTagNames(entries: readonly QuickEntry[]): string[] {
  const names = new Map<string, string>();
  for (const entry of entries) {
    if (!names.has(nameKey(entry.name))) names.set(nameKey(entry.name), entry.name);
    const value = entry.value;
    if (value?.kind === 'tag' && !names.has(nameKey(value.name))) {
      names.set(nameKey(value.name), value.name);
    }
  }
  return [...names.values()];
}

export async function resolveTagIds(
  names: readonly string[],
  resolve: (name: string) => Promise<number>,
): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const name of names) ids.set(nameKey(name), await resolve(name));
  return ids;
}

export function buildOps(
  entries: readonly QuickEntry[],
  tagIds: ReadonlyMap<string, number>,
): BatchOp[] {
  const idOf = (name: string) => {
    const id = tagIds.get(nameKey(name));
    if (id === undefined) throw new Error(`No tag “${name}”.`);
    return id;
  };
  const ops = new Map<string, BatchOp>();
  const withValues = new Set<number>();
  for (const entry of entries) {
    const tagId = idOf(entry.name);
    const value = entry.value;
    if (value === null) continue;
    withValues.add(tagId);
    const op: BatchOp = {
      op: 'addValue',
      tagId,
      value:
        value.kind === 'tag'
          ? { kind: 'tag', refTagId: idOf(value.name) }
          : value.kind === 'number'
            ? { kind: 'number', number: value.number }
            : { kind: 'text', text: value.text },
    };
    ops.set(JSON.stringify(op), op);
  }
  const tagOps: BatchOp[] = [];
  for (const entry of entries) {
    const tagId = idOf(entry.name);
    if (entry.value !== null || withValues.has(tagId)) continue;
    if (!tagOps.some((op) => op.tagId === tagId)) tagOps.push({ op: 'tag', tagId });
  }
  return [...tagOps, ...ops.values()];
}
