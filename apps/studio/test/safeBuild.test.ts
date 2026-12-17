import { describe, expect, it } from 'vitest';
import { gvb15g } from '@vs/vehicle-type';
import { safeBuild } from '../src/preview/safeBuild';

describe('safeBuild (Preview)', () => {
  it('returns the built value', () => {
    expect(safeBuild(gvb15g, (t) => t.id)).toEqual({ value: 'gvb-15g' });
  });
  it('turns a throwing build into an error message instead of blanking the page', () => {
    const r = safeBuild(gvb15g, () => {
      throw new Error('bad cross-section');
    });
    expect(r).toEqual({ error: 'bad cross-section' });
  });
});
