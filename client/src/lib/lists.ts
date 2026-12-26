export function without<T>(list: readonly T[], removed: Iterable<T>): T[] {
  const drop = new Set(removed);
  return list.filter((entry) => !drop.has(entry));
}

export function moveToEnd<T>(list: readonly T[], added: readonly T[]): T[] {
  return [...without(list, added), ...new Set(added)];
}

export function orderKeeper<T>(): (next: readonly T[]) => T[] {
  let order: T[] = [];
  return (next) => {
    const kept = without(order, without(order, next));
    order = [...kept, ...without(next, kept)];
    return order;
  };
}
