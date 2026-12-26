/** Edits of the search query text for the Browse page shortcuts (tag chips, the type filter,
 *  and the sort order). Each shortcut changes the text in the search box, so the box always
 *  shows the full query. The query language is in docs/search.md; the server parses it in
 *  `server/src/db/search_operations.ts`.
 *
 *  These functions look only at top-level terms: the words between spaces that are not in
 *  quotes or parentheses. */

export type TagMark = 'included' | 'excluded';

const KEYWORDS = ['and', 'or', 'not'];
/** Metadata names: an unquoted tag with one of these names reads as file metadata. */
const METADATA_FIELDS = [
  'size',
  'type',
  'extension',
  'created_at',
  'modified_at',
  'dir',
  'similar',
  'set',
];

const isKeyword = (term: string | undefined, keyword: string) => term?.toLowerCase() === keyword;
const isConnective = (term: string | undefined) => isKeyword(term, 'and') || isKeyword(term, 'or');
/** Commands (`sort:`, `group_by:`) are legal only at the top level of a query. */
const isCommand = (term: string) => /^(sort|group_by):/i.test(term);
const isSort = (term: string) => /^sort:/i.test(term);
const TYPE_TERM = /^type:([\w-]+)$/;

/** The tag name as one query word. Quotes it when the server would not read it back as
 *  the same tag (matches `quoteWord` for a specifier on the server). */
export function quoteTagName(name: string): string {
  const needsQuotes =
    name === '' ||
    name === '*' ||
    /[\s():?~"/]/.test(name) ||
    KEYWORDS.includes(name.toLowerCase()) ||
    METADATA_FIELDS.includes(name);
  return needsQuotes ? `"${name.replace(/[\\"]/g, '\\$&')}"` : name;
}

/** Splits a query into its top-level terms. A quoted string or a group in parentheses
 *  stays in one term. */
export function splitTerms(query: string): string[] {
  const terms: string[] = [];
  let term = '';
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i]!;
    if (quoted) {
      term += ch;
      if (ch === '\\' && i + 1 < query.length) term += query[++i];
      else if (ch === '"') quoted = false;
      continue;
    }
    if (/\s/.test(ch) && depth === 0) {
      if (term) terms.push(term);
      term = '';
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    term += ch;
  }
  if (term) terms.push(term);
  return terms;
}

/** Removes the term at `index` with a `not` in front of it, then the connective (`and`,
 *  `or`) that the removal left without a term. */
function removeTermAt(terms: string[], index: number): string[] {
  let start = index;
  while (start > 0 && isKeyword(terms[start - 1], 'not')) start--;
  const rest = [...terms.slice(0, start), ...terms.slice(index + 1)];
  if (isConnective(rest[start - 1])) rest.splice(start - 1, 1);
  else if (isConnective(rest[start])) rest.splice(start, 1);
  return rest;
}

/** Adds terms that all results must match. Commands move to the end. When the query has a
 *  top-level `or`, the old terms go in parentheses: `a or b` + `c` gives `(a or b) c`,
 *  because `a or b c` means `a or (b and c)`. */
function addTerms(terms: string[], added: string[]): string[] {
  const commands = terms.filter(isCommand);
  const expression = terms.filter((term) => !isCommand(term));
  const last = expression[expression.length - 1];
  // A query that ends with a keyword is not complete: the new term completes it.
  const complete = !KEYWORDS.some((keyword) => isKeyword(last, keyword));
  const wrapped =
    complete && expression.some((term) => isKeyword(term, 'or'))
      ? [`(${expression.join(' ')})`]
      : expression;
  return [...wrapped, ...added, ...commands];
}

/** The marks of the top-level terms: `included` for a plain term, `excluded` for a term
 *  after `not`. Look up a tag with `quoteTagName(tag.name)`. */
export function termMarks(query: string): Map<string, TagMark> {
  const marks = new Map<string, TagMark>();
  const terms = splitTerms(query);
  terms.forEach((term, i) => {
    if (KEYWORDS.includes(term.toLowerCase()) || marks.has(term)) return;
    marks.set(term, isKeyword(terms[i - 1], 'not') ? 'excluded' : 'included');
  });
  return marks;
}

/** A click on a tag shortcut. Adds the tag to the query, or `not tag` when `exclude` is
 *  set. A tag that is in the query with the same mark is removed; with the other mark it
 *  changes to the new mark. */
export function toggleTag(query: string, name: string, exclude = false): string {
  const word = quoteTagName(name);
  const added = exclude ? ['not', word] : [word];
  const terms = splitTerms(query);
  const index = terms.indexOf(word);
  if (index < 0) return addTerms(terms, added).join(' ');
  const excluded = isKeyword(terms[index - 1], 'not');
  const rest = removeTermAt(terms, index);
  return (excluded === exclude ? rest : addTerms(rest, added)).join(' ');
}

export type SortOption = { value: string; label: string };

/** The choices of the Sort dropdown, as `sort:` arguments. `''` is no sort command. In the
 *  folder view the sort also orders the folders: by the sum of their file sizes, their
 *  latest change, or their earliest file. */
export function sortOptions(mode: 'grid' | 'folders'): SortOption[] {
  const folders = mode === 'folders';
  return [
    { value: '', label: folders ? 'Name' : 'Default' },
    { value: '-size', label: folders ? 'Largest first (folder size)' : 'Largest first' },
    { value: 'size', label: folders ? 'Smallest first (folder size)' : 'Smallest first' },
    { value: '-modified_at', label: 'Newest change first' },
    { value: 'modified_at', label: 'Oldest change first' },
    { value: '-created_at', label: folders ? 'Newest first' : 'Newest file first' },
    { value: 'created_at', label: folders ? 'Oldest first' : 'Oldest file first' },
  ];
}

/** The sort of the query as the `sort:` argument (`-size`, `modified_at`), or `''`. */
export function sortOf(query: string): string {
  const term = splitTerms(query).find(isSort);
  return term ? term.slice('sort:'.length).toLowerCase() : '';
}

/** Replaces the sort commands of the query with one command, or with none for `''`. */
export function setSort(query: string, sort: string): string {
  const terms = splitTerms(query).filter((term) => !isSort(term));
  if (sort) terms.push(`sort:${sort}`);
  return terms.join(' ');
}

/** The value of the top-level `type:` filter (`image`, `video`), or `''`. */
export function typeOf(query: string): string {
  const terms = splitTerms(query);
  const term = terms.find((t, i) => TYPE_TERM.test(t) && !isKeyword(terms[i - 1], 'not'));
  return term ? TYPE_TERM.exec(term)![1]! : '';
}

/** Replaces the top-level `type:` filters with one filter, or with none for `''`. */
export function setType(query: string, type: string): string {
  let terms = splitTerms(query);
  for (;;) {
    const index = terms.findIndex((t, i) => TYPE_TERM.test(t) && !isKeyword(terms[i - 1], 'not'));
    if (index < 0) break;
    terms = removeTermAt(terms, index);
  }
  return (type ? addTerms(terms, [`type:${type}`]) : terms).join(' ');
}
