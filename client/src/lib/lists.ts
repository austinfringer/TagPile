/** Pure helpers for ordered lists with no repeats. */

/** `list` without the entries of `removed`. */
export function without<T>(list: readonly T[], removed: Iterable<T>): T[] {
  const drop = new Set(removed);
  return list.filter((entry) => !drop.has(entry));
}

/** Puts `added` at the end of `list`, each entry one time. */
export function moveToEnd<T>(list: readonly T[], added: readonly T[]): T[] {
  return [...without(list, added), ...new Set(added)];
}

/** Returns a function that gives each new list in a stable order: the entries of the last
 *  list keep their places, and new entries go to the end. */
export function orderKeeper<T>(): (next: readonly T[]) => T[] {
  let order: T[] = [];
  return (next) => {
    const kept = without(order, without(order, next));
    order = [...kept, ...without(next, kept)];
    return order;
  };
}
