import { gvb15g } from '@vs/vehicle-type';
import { describe, expect, it } from 'vitest';
import { draftToType } from '../src/derive';
import { draftFromType } from '../src/inverse';
import { rigIssue, validationIssue } from '../src/issues';
import type { FrontCalib, SideCalib } from '../src/draft';

describe('validationIssue: the step that fixes it, with a plain sentence first', () => {
  const cases: [string, string, string][] = [
    ['sections.0.doors.1', "door 'L1' extends outside the section", 'layout'],
    ['sections.0.doors.0', "door 'R1' overlaps the nose taper", 'nose'],
    ['sections.4.doors.0', 'duplicate door id \'L4\'', 'layout'],
    ['sections.0.nose', 'nose length 8 exceeds the section length 7', 'nose'],
    ['sections.2.nose', 'nose is only allowed on the first or last section', 'nose'],
    ['sections.0.nose.stations.1.t', 'Too big', 'nose'],
    ['crossSection', 'crossSection height 3.5 does not match specs.height 3.6', 'front'],
    ['sections.0.lights.2.size.0', 'Too small', 'planes'],
    ['sections.0.signs.0', "duplicate sign id 'front'", 'planes'],
    ['sections.4.fleetNumbers.0.position.1', 'Invalid', 'planes'],
    ['specs.height', 'Too small', 'layout'],
    ['jointGap', 'Too small', 'layout'],
    ['sections', 'section lengths + joints = 29, expected specs.length 30', 'layout'],
    ['sections.1.length', 'Too small', 'layout'],
    ['sections.0.runningGear.0', 'running gear at x=4 is outside the section', 'layout'],
    ['sections.2.pantograph', 'at most one pantograph per vehicle', 'layout'],
    ['id', 'String must contain at least 1 character(s)', 'check'],
  ];
  for (const [path, message, step] of cases) {
    it(`${path} → ${step}`, () => {
      const w = validationIssue(path, message);
      expect(w.step).toBe(step);
      expect(w.code).toBe('validation');
      // A plain sentence, then the schema detail.
      expect(w.message).toMatch(/^[A-Z][^(]*\. \(/);
      expect(w.message).toContain(`${path}: ${message}`);
    });
  }

  it('rig plane-miss warnings open the planes step', () => {
    const w = rigIssue('light_headlights_0: kept authored position, no shell surface found');
    expect(w).toMatchObject({ code: 'rig', step: 'planes' });
    expect(w.message).toMatch(/^[A-Z][^(]*\. \(light_headlights_0: kept authored position/);
  });
});

describe('draftToType routes issues to their step', () => {
  const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
  const FRONT: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };

  it('a door moved into the nose is a nose issue; a door outside its section is a layout issue', () => {
    const d = draftFromType(gvb15g, SIDE, FRONT, {});
    // Door 1 (single door behind the front cab): move it 60 px towards the front end.
    const nose = structuredClone(d);
    nose.side.doors[0] = { ...nose.side.doors[0], u0: nose.side.doors[0].u0 - 60, u1: nose.side.doors[0].u1 - 60 };
    const a = draftToType(nose);
    expect(a.ok).toBe(false);
    expect(a.warnings.filter((w) => w.code === 'validation').map((w) => w.step)).toContain('nose');
    expect(a.warnings.some((w) => w.step === 'check')).toBe(false);
  });

  it('a plane off the body is a planes issue', () => {
    const d = draftFromType(gvb15g, SIDE, FRONT, {});
    // A headlight rectangle far outside the body on the front image.
    d.front.headlight = [[1500, 100], [1550, 130]];
    d.touched.planes = ['headlight'];
    const { warnings } = draftToType(d);
    const rig = warnings.filter((w) => w.code === 'rig');
    expect(rig.length).toBeGreaterThan(0);
    expect(rig.every((w) => w.step === 'planes')).toBe(true);
  });
});
