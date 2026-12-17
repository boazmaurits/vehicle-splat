import { describe, expect, it } from 'vitest';
import { gvb15g } from '@vs/vehicle-type';
import { buildHash } from './buildHash';
import { readFileSync } from 'node:fs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/gvb15g-build-hash.json', import.meta.url), 'utf8')) as { gvb15g: string };

describe('silhouette end shell', () => {
  it('a type without detail builds byte-identical', () => {
    expect(buildHash(gvb15g)).toBe(fixture.gvb15g);
  });
});
