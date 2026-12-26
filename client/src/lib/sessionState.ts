const memory = new Map<string, unknown>();

export function recall<T>(key: string, fallback: T): T {
  return memory.has(key) ? (memory.get(key) as T) : fallback;
}

export function remember(key: string, value: unknown): void {
  memory.set(key, value);
}

export function clearSessionState(): void {
  memory.clear();
}
