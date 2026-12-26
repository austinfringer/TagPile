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
export const ZOOM_STEP = 1.25;

export const FIT: ZoomState = { scale: 1, x: 0, y: 0 };

const clamp = (value: number, limit: number) => Math.min(Math.max(value, -limit), limit) + 0;

export function clampPan(state: ZoomState, stage: Size): ZoomState {
  return {
    scale: state.scale,
    x: clamp(state.x, ((state.scale - 1) * stage.width) / 2),
    y: clamp(state.y, ((state.scale - 1) * stage.height) / 2),
  };
}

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
