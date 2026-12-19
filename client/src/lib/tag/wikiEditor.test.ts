import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { buildWikiTagLookup } from './wiki';
import { tagLinkRaw, wikiExtensions, type WikiExtensionOptions } from './wikiEditor';

const lookup = buildWikiTagLookup([
  { tagId: 3, name: 'Mario', color: '#ff0000' },
  { tagId: 5, name: 'Pet', color: null },
]);

let editor: Editor | null = null;

function open(markdown: string, options: WikiExtensionOptions = {}) {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: wikiExtensions({ getLookup: () => lookup, ...options }),
    content: markdown,
    contentType: 'markdown',
  });
  return { editor, element };
}

describe('wiki editor', () => {
  afterEach(() => {
    editor?.destroy();
    editor = null;
    document.body.innerHTML = '';
  });

  it('keeps markdown the same through a load and a save', () => {
    const markdown = [
      '# Head',
      '',
      'A **bold**, *em*, ~~del~~, and `code` word.',
      '',
      '- one',
      '- two',
      '  - nested',
      '',
      '1. a',
      '2. b',
      '',
      '> quote',
      '',
      '```',
      'x = 1',
      '```',
      '',
      '---',
      '',
      '[site](https://example.com)',
    ].join('\n');
    expect(open(markdown).editor.getMarkdown()).toBe(markdown);
  });

  it('reads the old wiki syntax', () => {
    const { editor } = open('__bold__ and _em_');
    expect(editor.getMarkdown()).toBe('**bold** and *em*');
  });

  it('escapes markdown characters in plain text', () => {
    const { editor } = open('literal \\*stars\\*');
    expect(editor.getText()).toBe('literal *stars*');
    expect(editor.getMarkdown()).toBe('literal \\*stars\\*');
  });

  it('reads [[...]] as a tag link and writes it back as written', () => {
    const { editor, element } = open('See [[3|Mario]], [[pet]], and [[nobody]].');
    const raws: unknown[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'tagLink') raws.push(node.attrs.raw);
    });
    expect(raws).toEqual(['3|Mario', 'pet', 'nobody']);
    expect(editor.getMarkdown()).toBe('See [[3|Mario]], [[pet]], and [[nobody]].');

    // A resolved link is a chip with the tag's context menu data; an unknown one is text.
    const chips = element.querySelectorAll<HTMLElement>('.wiki-tag-link');
    expect([...chips].map((c) => [c.textContent, c.dataset.tagId])).toEqual([
      ['Mario', '3'],
      ['pet', '5'],
    ]);
    expect(element.querySelector('.wiki-unresolved')?.textContent).toBe('[[nobody]]');
  });

  it('opens a tag when the user clicks its link in read-only mode', () => {
    const opened: number[] = [];
    const { editor, element } = open('[[3|Mario]]', { onOpen: (id) => opened.push(id) });
    const chip = element.querySelector<HTMLElement>('.wiki-tag-link')!;
    chip.click();
    expect(opened).toEqual([]);
    editor.setEditable(false);
    chip.click();
    expect(opened).toEqual([3]);
  });

  it('drops a link with an unsafe address', () => {
    const { editor } = open('[bad](javascript:alert(1))');
    expect(JSON.stringify(editor.getJSON())).not.toContain('javascript:');
  });

  it('writes a link target that the parser reads back', () => {
    expect(tagLinkRaw(3, 'Mario')).toBe('3|Mario');
    expect(tagLinkRaw(3, 'a]]b|c')).toBe('3|a  b c');
  });
});
