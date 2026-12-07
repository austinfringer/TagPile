import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDirectoriesToSelection,
  addToSelection,
  clientSelection,
  isDirectorySelected,
  mostRecentEntry,
  select,
  selectDirectory,
  selectedDirectories,
  clearSelection,
  isSelected,
  mostRecentSelection,
  selectionCount,
  selectionIds,
  toggleSelection,
} from './selection.svelte';

describe('selection', () => {
  beforeEach(() => clearSelection());

  it('starts empty', () => {
    expect(selectionIds()).toEqual([]);
    expect(selectionCount()).toBe(0);
    expect(mostRecentSelection()).toBeNull();
  });

  it('adds ids in selection order and tracks the most recent', () => {
    toggleSelection(3);
    toggleSelection(7);
    toggleSelection(5);

    expect(selectionIds()).toEqual([3, 7, 5]);
    expect(isSelected(7)).toBe(true);
    expect(isSelected(9)).toBe(false);
    expect(mostRecentSelection()).toBe(5);
  });

  it('toggling a selected id removes it', () => {
    toggleSelection(3);
    toggleSelection(7);
    toggleSelection(7);

    expect(selectionIds()).toEqual([3]);
    expect(mostRecentSelection()).toBe(3);
  });

  it('re-selecting a removed id makes it the most recent again', () => {
    toggleSelection(3);
    toggleSelection(7);
    toggleSelection(3);
    toggleSelection(3);

    expect(selectionIds()).toEqual([7, 3]);
    expect(mostRecentSelection()).toBe(3);
  });

  it('addToSelection appends ids in order and moves selected ids to the end', () => {
    toggleSelection(3);
    toggleSelection(7);
    addToSelection([5, 3, 5]);

    expect(selectionIds()).toEqual([7, 5, 3]);
    expect(mostRecentSelection()).toBe(3);
  });

  it('clear empties the selection', () => {
    toggleSelection(1);
    toggleSelection(2);
    clearSelection();

    expect(selectionIds()).toEqual([]);
    expect(mostRecentSelection()).toBeNull();
  });

  describe('directories', () => {
    const ctrl = { ctrlKey: true } as MouseEvent;

    it('counts files and directories, but selectionIds stays file-only', () => {
      select(1);
      selectDirectory('a', ctrl);
      expect(selectionCount()).toBe(2);
      expect(selectionIds()).toEqual([1]);
      expect(selectedDirectories()).toEqual(['a']);
      expect(isDirectorySelected('a')).toBe(true);
      expect(mostRecentSelection()).toBe(1);
      expect(mostRecentEntry()).toEqual({ kind: 'directory', path: 'a' });
    });

    it('a plain select clears both lists', () => {
      selectDirectory('a');
      select(5);
      expect(selectedDirectories()).toEqual([]);
      expect(mostRecentEntry()).toEqual({ kind: 'file', fileId: 5 });
      selectDirectory('b');
      expect(selectionIds()).toEqual([]);
      selectDirectory('b');
      expect(selectionCount()).toBe(0);
      expect(mostRecentEntry()).toBeNull();
    });

    it('ctrl toggles and the most recent entry falls back', () => {
      select(1);
      selectDirectory('a', ctrl);
      selectDirectory('a', ctrl);
      expect(selectedDirectories()).toEqual([]);
      expect(mostRecentEntry()).toEqual({ kind: 'file', fileId: 1 });
    });

    it('addDirectoriesToSelection moves repeats to the end', () => {
      addDirectoriesToSelection(['a', 'b', 'a']);
      addDirectoriesToSelection(['a']);
      expect(selectedDirectories()).toEqual(['b', 'a']);
      clearSelection();
      expect(selectedDirectories()).toEqual([]);
      expect(mostRecentEntry()).toBeNull();
    });

    it('clientSelection adds the query only with directories', () => {
      expect(clientSelection('cat')).toEqual({});
      addToSelection([2, 3]);
      expect(clientSelection('cat')).toEqual({ fileIds: [2, 3] });
      addDirectoriesToSelection(['']);
      expect(clientSelection('cat')).toEqual({ fileIds: [2, 3], directories: [''], query: 'cat' });
      expect(clientSelection('  ')).toEqual({ fileIds: [2, 3], directories: [''] });
    });
  });
});
