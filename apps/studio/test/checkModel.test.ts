import { describe, expect, it } from 'vitest';
import { gvb15g } from '@vs/vehicle-type';
import { validationIssue, type Warning } from '@vs/type-editor-core';
import { issueRows, saveGate } from '../src/editor/checkModel';

describe('Check: Download/Save gating', () => {
  it('enabled only for a valid type and while not busy', () => {
    expect(saveGate({ type: gvb15g, warnings: [], ok: true }, false)).toEqual({ enabled: true });
    expect(saveGate({ type: gvb15g, warnings: [], ok: true }, true).enabled).toBe(false);
    const bad = saveGate({ type: gvb15g, warnings: [validationIssue('crossSection', 'x')], ok: false }, false);
    expect(bad.enabled).toBe(false);
    expect(bad.reason).toMatch(/validation/);
    expect(saveGate({ warnings: [], ok: false }, false).enabled).toBe(false);
  });
});

describe('Check: issue rows', () => {
  it('groups issues by step in step order; every row opens the step that fixes it', () => {
    const ws: Warning[] = [
      validationIssue('crossSection', 'too wide'),
      { code: 'rig', step: 'planes', message: 'p' },
      validationIssue('sections.0.doors.0', "door 'R1' overlaps the nose taper"),
      validationIssue('sections.0.doors.1', 'outside'),
    ];
    const rows = issueRows(ws);
    expect(rows.map((r) => r.step)).toEqual(['layout', 'front', 'nose', 'planes']);
    expect(rows.map((r) => r.label)).toEqual(['2 Layout', '3 Front image & outline', '4 Nose', '5 Lamps & signs']);
    for (const r of rows) for (const w of r.items) expect(w.step).toBe(r.step);
    expect(rows.find((r) => r.step === 'nose')!.items[0].message).toMatch(/^A door reaches into the nose taper/);
  });
});
