import type { Px } from '@vs/type-editor-core';

/**
 * Click versus drag on the image canvas (pure, screen px). A press that stays within CLICK_SLOP
 * is a click: it places in place mode, even on top of a guide. Moving past the slop starts a drag:
 * of the guide under the press (hit), otherwise a pan. A drag never places.
 */
export const CLICK_SLOP = 4;

export interface Gesture { start: Px; hit: boolean; moved: boolean }
export type MoveAction = 'none' | 'drag' | 'pan';

export const startGesture = (start: Px, hit: boolean): Gesture => ({ start, hit, moved: false });

export function gestureMove(g: Gesture, s: Px): { g: Gesture; action: MoveAction } {
  const moved = g.moved || Math.hypot(s[0] - g.start[0], s[1] - g.start[1]) > CLICK_SLOP;
  const next = moved === g.moved ? g : { ...g, moved };
  return { g: next, action: !moved ? 'none' : g.hit ? 'drag' : 'pan' };
}

export function gestureUp(g: Gesture, mode: 'place' | 'pan', canPlace: boolean): 'place' | 'none' {
  return !g.moved && mode === 'place' && canPlace ? 'place' : 'none';
}
