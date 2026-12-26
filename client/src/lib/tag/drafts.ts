import type { TagValue } from '../api';

interface AliasDraftRow {
  aliasId: number;
  originalText: string;
  textDraft: string;
}

interface ValueDraftRow {
  valueId: number;
  kind: TagValue['kind'];
  original: TagValue;
  textDraft: string;
  numberDraft: string;
}

function carry(draft: string, wasSaved: string, isSaved: string): string {
  return draft === wasSaved || draft.trim() === isSaved ? isSaved : draft;
}

export function keepAliasDrafts<T extends AliasDraftRow>(previous: T[], next: T[]): T[] {
  return next.map((row) => {
    const old = previous.find((r) => r.aliasId === row.aliasId);
    if (!old) return row;
    return { ...row, textDraft: carry(old.textDraft, old.originalText, row.originalText) };
  });
}

const savedText = (value: TagValue) => (value.kind === 'text' ? value.text : '');
const savedNumber = (value: TagValue) => (value.kind === 'number' ? String(value.number) : '');

export function keepValueDrafts<T extends ValueDraftRow>(previous: T[], next: T[]): T[] {
  return next.map((row) => {
    const old = previous.find((r) => r.valueId === row.valueId && r.kind === row.kind);
    if (!old) return row;
    return {
      ...row,
      textDraft: carry(old.textDraft, savedText(old.original), savedText(row.original)),
      numberDraft: carry(old.numberDraft, savedNumber(old.original), savedNumber(row.original)),
    };
  });
}
