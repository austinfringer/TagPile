/** Messages between the TagPile windows of one browser profile. The other windows get each
 *  message; the window that sends it does not. Until `startWindowSync` runs (tests), or in a
 *  browser with no BroadcastChannel, nothing is sent. */

export interface SyncMessage {
  type: string;
  [key: string]: unknown;
}

/** The part of BroadcastChannel that this module uses. */
export interface SyncChannel {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

let channel: SyncChannel | null = null;
const handlers = new Map<string, (message: SyncMessage) => void>();

/** Sets the handler for one message type. */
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
