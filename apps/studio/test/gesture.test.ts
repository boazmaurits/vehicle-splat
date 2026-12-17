import { describe, expect, it } from 'vitest';
import { CLICK_SLOP, MIN_RECT_SCREEN_PX, gestureMove, gestureUp, rectBigEnough, startGesture } from '../src/editor/gesture';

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

describe('pointer gesture: draw mode (rectangles)', () => {
  it('a drag on empty space draws instead of panning, and ends as a draw', () => {
    let g = startGesture([10, 10], false, true);
    expect(gestureMove(g, [12, 11]).action).toBe('none');
    const r = gestureMove(g, [40, 30]);
    expect(r.action).toBe('draw');
    g = r.g;
    expect(gestureUp(g, 'draw', true)).toBe('draw');
  });
  it('a guide hit still wins in draw mode: the corner handle is dragged', () => {
    const r = gestureMove(startGesture([10, 10], true, true), [40, 30]);
    expect(r.action).toBe('drag');
    expect(gestureUp(r.g, 'draw', true)).toBe('none');
  });
  it('a click in draw mode does nothing; without an image nothing is drawn', () => {
    expect(gestureUp(startGesture([10, 10], false, true), 'draw', true)).toBe('none');
    const r = gestureMove(startGesture([10, 10], false, true), [40, 30]);
    expect(gestureUp(r.g, 'draw', false)).toBe('none');
  });
});

describe('rectBigEnough (draw mode)', () => {
  it('drops rubber bands under 8 screen px on either side', () => {
    expect(MIN_RECT_SCREEN_PX).toBe(8);
    expect(rectBigEnough([0, 0], [8, 8])).toBe(true);
    expect(rectBigEnough([10, 10], [2, 30])).toBe(true);
    expect(rectBigEnough([0, 0], [7.9, 40])).toBe(false);
    expect(rectBigEnough([0, 0], [40, 5])).toBe(false);
  });
});
