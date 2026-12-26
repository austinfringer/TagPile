export interface SyncMessage {
  type: string;
  [key: string]: unknown;
}

export interface SyncChannel {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

let channel: SyncChannel | null = null;
const handlers = new Map<string, (message: SyncMessage) => void>();

export function onSync(type: string, handler: (message: SyncMessage) => void): void {
  handlers.set(type, handler);
}

export function postSync(message: SyncMessage): void {
  channel?.postMessage(message);
}

export function startWindowSync(
  next: SyncChannel | null = typeof BroadcastChannel === 'undefined'
    ? null
    : new BroadcastChannel('tagpile'),
): void {
  channel = next;
  if (!next) return;
  next.onmessage = (event) => {
    const message = event.data as SyncMessage;
    handlers.get(message.type)?.(message);
  };
}
