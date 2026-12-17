import type { Px } from '@vs/type-editor-core';

/**
 * Click versus drag on the image canvas (pure, screen px). A press that stays within CLICK_SLOP
 * is a click: it places in place mode, even on top of a guide. Moving past the slop starts a drag:
 * of the guide under the press (hit), otherwise a pan, or in draw mode a rubber-band rectangle.
 * A drag never places.
 */
export const CLICK_SLOP = 4;

export type CanvasMode = 'place' | 'pan' | 'draw';
export interface Gesture { start: Px; hit: boolean; moved: boolean; draw: boolean }
export type MoveAction = 'none' | 'drag' | 'pan' | 'draw';

/** `draw`: a drag on empty space draws a rectangle instead of panning. */
export const startGesture = (start: Px, hit: boolean, draw = false): Gesture => ({ start, hit, moved: false, draw });

export function gestureMove(g: Gesture, s: Px): { g: Gesture; action: MoveAction } {
  const moved = g.moved || Math.hypot(s[0] - g.start[0], s[1] - g.start[1]) > CLICK_SLOP;
  const next = moved === g.moved ? g : { ...g, moved };
  return { g: next, action: !moved ? 'none' : g.hit ? 'drag' : g.draw ? 'draw' : 'pan' };
}

export function gestureUp(g: Gesture, mode: CanvasMode, canPlace: boolean): 'place' | 'draw' | 'none' {
  if (!canPlace) return 'none';
  if (!g.moved) return mode === 'place' ? 'place' : 'none';
  return g.draw && !g.hit ? 'draw' : 'none';
}

/** Rubber-band rectangles smaller than this (screen px, either side) are dropped as accidental. */
export const MIN_RECT_SCREEN_PX = 8;

/** Is a drawn rectangle (two corners, screen px) big enough to keep? */
export const rectBigEnough = (a: Px, b: Px): boolean =>
  Math.abs(b[0] - a[0]) >= MIN_RECT_SCREEN_PX && Math.abs(b[1] - a[1]) >= MIN_RECT_SCREEN_PX;
