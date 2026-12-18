import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../test/helpers.ts';
import { openDatabase, runMigrations, type Db } from './index.ts';
import * as libOps from './library_operations.ts';
import { migrations } from './migrations.ts';
import { resolveTagColors } from './tag_colors.ts';
import * as tagOps from './tagging_operations.ts';

describe('tag color inheritance', () => {
  let db: Db;
  let libraryId: number;
  beforeEach(() => {
    db = createTestDb();
    libraryId = libOps.createLibrary(db, 'lib', '/data/lib');
  });
  afterEach(() => db.close());

  const tag = (alias: string, color: string | null, parentId?: number) =>
    tagOps.createTag(db, { alias, libraryId, color, parentId });

  it('walks up the parent chain to the nearest color', () => {
    const root = tag('animals', '#ff0000');
    const mid = tag('cats', null, root);
    const leaf = tag('tabby', null, mid);
    const own = tag('siamese', '#00ff00', mid);
    const bare = tag('loose', null);
    const colors = resolveTagColors(db, [root, mid, leaf, own, bare]);
    expect(colors.get(root)).toBe('#ff0000');
    expect(colors.get(mid)).toBe('#ff0000');
    expect(colors.get(leaf)).toBe('#ff0000');
    expect(colors.get(own)).toBe('#00ff00');
    expect(colors.get(bare)).toBeNull();
  });

  it('follows the primary parent, and a parent change shows at once', () => {
    const red = tag('red', '#ff0000');
    const blue = tag('blue', '#0000ff');
    const child = tag('child', null, red);
    tagOps.createParentTagValue(db, child, blue, { primary: true });
    expect(resolveTagColors(db, [child]).get(child)).toBe('#0000ff');
    tagOps.updateTag(db, blue, libraryId, { color: '#123456' });
    expect(resolveTagColors(db, [child]).get(child)).toBe('#123456');
  });

  it('marks inherited colors in the tag list, graph, and detail', () => {
    const root = tag('animals', '#ff0000');
    const child = tag('cats', null, root);
    const listed = tagOps.listTags(db, libraryId, { limit: 10, offset: 0 }).tags;
    expect(listed.find((t) => t.tagId === child)).toMatchObject({
      color: '#ff0000',
      colorInherited: true,
    });
    expect(listed.find((t) => t.tagId === root)).toMatchObject({ colorInherited: false });
    const node = tagOps.getTagGraph(db, libraryId).tags.find((t) => t.tagId === child);
    expect(node?.color).toBe('#ff0000');
    const detail = tagOps.getTagDetail(db, child, libraryId);
    expect(detail.tag.color).toBeNull();
    expect(detail.effectiveColor).toBe('#ff0000');
    expect(detail.parents[0]?.color).toBe('#ff0000');
    const rootDetail = tagOps.getTagDetail(db, root, libraryId);
    expect(rootDetail.children[0]?.color).toBe('#ff0000');
  });
});

describe('0005_inherited_tag_colors', () => {
  let db: Db;
  afterEach(() => db?.close());

  it('clears the old Quick tag default color and keeps other colors', () => {
    db = openDatabase(':memory:');
    const index = migrations.findIndex((m) => m.name === '0005_inherited_tag_colors');
    runMigrations(db, migrations.slice(0, index));
    const libraryId = libOps.createLibrary(db, 'lib', '/data/lib');
    const old = tagOps.createTag(db, { alias: 'old', libraryId, color: '#2563EB' });
    const chosen = tagOps.createTag(db, { alias: 'chosen', libraryId, color: '#ff8800' });
    runMigrations(db);
    expect(tagOps.getTag(db, old)?.color).toBeNull();
    expect(tagOps.getTag(db, chosen)?.color).toBe('#ff8800');
  });
});
