/** A counter that goes up when the sets change (create, add, remove), in this window or in
 *  another one. The file search and the folder listing read it, so they load again. */
import { onSync, postSync } from './windowSync';

let stamp = $state(0);

export function setsStamp(): number {
  return stamp;
}

export function notifySetsChanged(): void {
  stamp++;
  postSync({ type: 'sets' });
}

onSync('sets', () => stamp++);
