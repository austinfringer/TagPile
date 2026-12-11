/** Zoom and pan math for the image viewer. The image fits the stage at scale 1 and is drawn
 *  with `translate(x, y) scale(scale)` around the center of the stage. Points and offsets
 *  are in pixels from the center of the stage. */

export interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
/** Scale change of one zoom step (a button, a key, or one wheel notch). */
export const ZOOM_STEP = 1.25;

export const FIT: ZoomState = { scale: 1, x: 0, y: 0 };

// The `+ 0` changes -0 to 0.
const clamp = (value: number, limit: number) => Math.min(Math.max(value, -limit), limit) + 0;

/** Keeps the scaled stage over the stage, so the image cannot leave the view. */
export function clampPan(state: ZoomState, stage: Size): ZoomState {
  return {
    scale: state.scale,
    x: clamp(state.x, ((state.scale - 1) * stage.width) / 2),
    y: clamp(state.y, ((state.scale - 1) * stage.height) / 2),
  };
}

/** Multiplies the scale by `factor`. The image point under `point` stays under it. */
export function zoomAt(
  state: ZoomState,
  factor: number,
  point: { x: number; y: number },
  stage: Size,
): ZoomState {
  const scale = Math.min(Math.max(state.scale * factor, MIN_SCALE), MAX_SCALE);
  const ratio = scale / state.scale;
  return clampPan(
    {
      scale,
      x: point.x - (point.x - state.x) * ratio,
      y: point.y - (point.y - state.y) * ratio,
    },
    stage,
  );
}

export function panBy(state: ZoomState, dx: number, dy: number, stage: Size): ZoomState {
  return clampPan({ scale: state.scale, x: state.x + dx, y: state.y + dy }, stage);
}
