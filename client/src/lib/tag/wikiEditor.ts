/** The Tiptap setup of the tag wiki. The wiki is stored as markdown: the `Markdown`
 *  extension reads and writes it, and the `tagLink` node reads and writes `[[...]]`. */
import { Node, nodeInputRule, type Extensions, type JSONContent } from '@tiptap/core';
import Link from '@tiptap/extension-link';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { tagColorSpec } from '../tagColors';
import { isSafeHref, resolveWikiTagLink, type WikiTagLookup } from './wiki';

const EMPTY_LOOKUP: WikiTagLookup = { byId: new Map(), byAlias: new Map() };

/** `[[target]]` or `[[target|label]]`. The target is a tag id or an alias. */
const TAG_LINK_RE = /^\[\[([^\][\n]+)\]\]/;

export interface TagLinkOptions {
  /** Resolves `[[...]]` to a tag. Called each time a link draws. */
  getLookup: () => WikiTagLookup;
  /** Called when the user clicks a resolved link while the editor is read-only. */
  onOpen: (tagId: number) => void;
}

export interface TagLinkStorage {
  /** Draw functions of the links on show. `refreshTagLinks` calls them. */
  redraws: Set<() => void>;
}

declare module '@tiptap/core' {
  interface Storage {
    tagLink: TagLinkStorage;
  }
}

/** Draw `[[raw]]` into `dom` as a tag chip, or as plain text when no tag matches. */
function drawTagLink(dom: HTMLElement, raw: string, lookup: WikiTagLookup) {
  const resolved = resolveWikiTagLink(raw, lookup);
  dom.textContent = resolved.tagId === null ? `[[${resolved.label}]]` : resolved.label;
  dom.className = resolved.tagId === null ? 'wiki-unresolved' : 'wiki-tag-link';
  if (resolved.tagId === null) {
    dom.removeAttribute('style');
    delete dom.dataset.context;
    delete dom.dataset.tagId;
    delete dom.dataset.tagName;
    return;
  }
  const spec = tagColorSpec(resolved.color);
  dom.style.backgroundColor = spec.fill;
  dom.style.borderColor = spec.border;
  dom.style.color = spec.text;
  // The app context menu reads these attributes.
  dom.dataset.context = 'tag';
  dom.dataset.tagId = String(resolved.tagId);
  dom.dataset.tagName = resolved.label;
}

export const TagLink = Node.create<TagLinkOptions, TagLinkStorage>({
  name: 'tagLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { getLookup: () => EMPTY_LOOKUP, onOpen: () => {} };
  },

  addStorage() {
    return { redraws: new Set() };
  },

  addAttributes() {
    // The text between the brackets, kept as written so the markdown does not change.
    return { raw: { default: '' } };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-wiki-link]',
        getAttrs: (element) => ({ raw: element.getAttribute('data-wiki-link') ?? '' }),
      },
    ];
  },

  renderHTML({ node }) {
    return ['span', { 'data-wiki-link': node.attrs.raw }, `[[${node.attrs.raw}]]`];
  },

  renderText({ node }) {
    return `[[${node.attrs.raw}]]`;
  },

  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('span');
      let raw = String(node.attrs.raw);
      const redraw = () => drawTagLink(dom, raw, this.options.getLookup());
      redraw();
      this.storage.redraws.add(redraw);
      dom.addEventListener('click', (event) => {
        if (editor.isEditable) return;
        const id = Number(dom.dataset.tagId);
        if (!Number.isInteger(id)) return;
        event.preventDefault();
        this.options.onOpen(id);
      });
      return {
        dom,
        update: (next) => {
          if (next.type.name !== 'tagLink') return false;
          raw = String(next.attrs.raw);
          redraw();
          return true;
        },
        destroy: () => {
          this.storage.redraws.delete(redraw);
        },
      };
    };
  },

  addInputRules() {
    // Typing the closing `]]` of a link turns it into a link.
    return [
      nodeInputRule({
        find: /\[\[([^\][\n]+)\]\]$/,
        type: this.type,
        getAttributes: (match) => ({ raw: match[1] }),
      }),
    ];
  },

  markdownTokenName: 'tagLink',
  markdownTokenizer: {
    name: 'tagLink',
    level: 'inline',
    start: (src: string) => src.indexOf('[['),
    tokenize: (src: string) => {
      const match = TAG_LINK_RE.exec(src);
      if (!match) return undefined;
      return { type: 'tagLink', raw: match[0], text: match[1] };
    },
  },

  parseMarkdown(token, helpers) {
    return helpers.createNode('tagLink', { raw: token.text ?? '' });
  },

  renderMarkdown(node: JSONContent) {
    return `[[${String(node.attrs?.raw ?? '')}]]`;
  },
});

/** A link that accepts only the addresses that the wiki allows. A markdown link with
 *  another address loads as plain text. */
const SafeLink = Link.extend({
  parseMarkdown(token, helpers) {
    const content = helpers.parseInline(token.tokens ?? []);
    if (typeof token.href !== 'string' || !isSafeHref(token.href)) return content;
    return helpers.applyMark('link', content, { href: token.href, title: token.title || null });
  },
}).configure({
  openOnClick: false,
  autolink: true,
  isAllowedUri: (url) => isSafeHref(url),
  HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
});

/** Draw every tag link again, for example after the tag names or colors change. */
export function refreshTagLinks(storage: TagLinkStorage | undefined): void {
  for (const redraw of storage?.redraws ?? []) redraw();
}

export interface WikiExtensionOptions extends Partial<TagLinkOptions> {
  placeholder?: string;
}

export function wikiExtensions(options: WikiExtensionOptions = {}): Extensions {
  return [
    StarterKit.configure({
      link: false,
      // Underline has no markdown form.
      underline: false,
    }),
    SafeLink,
    Markdown,
    Placeholder.configure({ placeholder: options.placeholder ?? '' }),
    TagLink.configure({
      getLookup: options.getLookup ?? (() => EMPTY_LOOKUP),
      onOpen: options.onOpen ?? (() => {}),
    }),
  ];
}

/** The `[[target|label]]` text for a link to a tag. */
export function tagLinkRaw(tagId: number, label: string): string {
  return `${tagId}|${label.replace(/[[\]|\n]/g, ' ').trim()}`;
}
