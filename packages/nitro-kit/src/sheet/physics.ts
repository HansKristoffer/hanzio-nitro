/**
 * Pure native bottom-sheet drag physics:
 * - 1:1 tracking downward
 * - iOS-style rubber-band resistance upward past the resting top
 * - Backdrop opacity interpolation during interactive drag
 * - Distance + velocity flick dismiss threshold
 */

/** Minimum downward drag distance (pt) to trigger dismiss without a fast flick. */
export const DISMISS_DISTANCE_MAX = 120;
/** Fraction of sheet height that triggers dismiss on shorter sheets. */
export const DISMISS_HEIGHT_RATIO = 0.28;
/** Downward release velocity (pt/s) that triggers a flick dismiss. */
export const DISMISS_VELOCITY_Y = 620;

export function rubberBandOffset(dy: number): number {
  if (dy >= 0) return dy;
  return -Math.min(48, Math.pow(-dy, 0.72) * 1.35);
}

/**
 * True when a drag that starts now should move the sheet. Upward drags and drags in a scrolled body
 * belong to the ScrollView.
 */
export function shouldDragSheet(dx: number, dy: number, scrollOffsetY: number): boolean {
  return dy > Math.abs(dx) && scrollOffsetY <= 1;
}

export function backdropOpacityForDrag(dy: number, panelHeight: number): number {
  if (dy <= 0) return 1;
  const span = Math.max(panelHeight, 260);
  const progress = Math.min(1, dy / span);
  return Math.max(0.08, 1 - progress * 0.92);
}

export function shouldDismissSheet(dy: number, velocityY: number, panelHeight: number): boolean {
  if (dy <= 0) return false;
  if (velocityY >= DISMISS_VELOCITY_Y && dy >= 16) return true;
  const threshold = Math.min(DISMISS_DISTANCE_MAX, Math.max(72, panelHeight * DISMISS_HEIGHT_RATIO));
  return dy >= threshold;
}

/**
 * Computes a velocity-aware exit duration (seconds) so fast flicks continue out without feeling
 * sticky, while slow drags and backdrop taps exit cleanly.
 */
export function sheetDismissDuration(remainingDistance: number, velocityY = 0): number {
  const dist = Math.max(40, Number.isFinite(remainingDistance) ? remainingDistance : 360);
  const vy = Number.isFinite(velocityY) ? Math.max(0, velocityY) : 0;
  if (vy <= 100) return 0.2;
  return Math.max(0.1, Math.min(0.2, dist / vy));
}
