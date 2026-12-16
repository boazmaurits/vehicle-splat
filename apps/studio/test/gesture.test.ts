import { describe, expect, it } from 'vitest';
import { CLICK_SLOP, gestureMove, gestureUp, startGesture } from '../src/editor/gesture';

describe('pointer gesture: a click places, a drag moves', () => {
  it('a click on a guide (jitter within the slop) places and never moves the guide', () => {
    let g = startGesture([100, 100], true);
    const r = gestureMove(g, [101, 99]);
    expect(r.action).toBe('none');
    g = r.g;
    expect(gestureUp(g, 'place', true)).toBe('place');
  });
  it('a drag on a guide moves it only after the slop, and does not place', () => {
    let g = startGesture([100, 100], true);
    expect(gestureMove(g, [100 + CLICK_SLOP, 100]).action).toBe('none');
    const r = gestureMove(g, [100 + CLICK_SLOP + 1, 100]);
    expect(r.action).toBe('drag');
    g = r.g;
    // Once moving, coming back inside the slop keeps dragging.
    expect(gestureMove(g, [100, 100]).action).toBe('drag');
    expect(gestureUp(g, 'place', true)).toBe('none');
  });
  it('a drag on empty space pans and does not place', () => {
    const r = gestureMove(startGesture([10, 10], false), [30, 10]);
    expect(r.action).toBe('pan');
    expect(gestureUp(r.g, 'place', true)).toBe('none');
  });
  it('a click places only in place mode with an image', () => {
    const g = startGesture([10, 10], false);
    expect(gestureUp(g, 'place', true)).toBe('place');
    expect(gestureUp(g, 'pan', true)).toBe('none');
    expect(gestureUp(g, 'place', false)).toBe('none');
  });
});
