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
