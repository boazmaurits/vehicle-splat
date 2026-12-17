import { describe, expect, it } from 'vitest';
import { newDraft } from '../src/index';

describe('draft', () => {
  it('newDraft has spec defaults', () => {
    const d = newDraft('t1', 'Test');
    expect(d.known).toEqual({ length: 30, width: 2.4, floorHeight: 0.31 });
    expect(d.side.widthScaleTip).toBe(0.8);
    expect(d.side.mirrorSides).toBe(true);
    expect(d.rearSameAsFront).toBe(true);
    expect(d.touched).toEqual({ outline: false, nose: false, planes: [] });
  });
});
