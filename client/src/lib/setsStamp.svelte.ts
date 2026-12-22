/** A counter that goes up when the sets change (create, add, remove). The file search and
 *  the folder listing read it, so they load again. */
let stamp = $state(0);

export function setsStamp(): number {
  return stamp;
}

export function notifySetsChanged(): void {
  stamp++;
}
