/** In-memory state of a page for the time the app stays open. A page reads it when it
 *  opens and writes it as the user changes the view, so the view is the same after the
 *  user goes to another page and comes back. A reload clears it. */

const memory = new Map<string, unknown>();

export function recall<T>(key: string, fallback: T): T {
  return memory.has(key) ? (memory.get(key) as T) : fallback;
}

export function remember(key: string, value: unknown): void {
  memory.set(key, value);
}

/** For tests. */
export function clearSessionState(): void {
  memory.clear();
}
