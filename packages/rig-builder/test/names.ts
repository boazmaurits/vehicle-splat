import { gvb15g } from '@vs/vehicle-type';

export const contractNames = (): string[] => {
  const n: string[] = ['vehicle', 'sign_front', 'fleet_0', 'fleet_1', 'pantograph', 'panto_lower', 'panto_upper', 'panto_head'];
  for (let i = 0; i < 5; i++) n.push(`body_${i}`, `shell_${i}`, `floor_${i}`, `interior_${i}`);
  for (let j = 0; j < 4; j++) n.push(`bellows_${j}`);
  for (const d of gvb15g.sections.flatMap((s) => s.doors)) {
    n.push(`door_${d.id}`);
    for (let k = 0; k < d.leaves; k++) n.push(`door_${d.id}_leaf_${k}`);
  }
  n.push('bogie_0_0', 'bogie_2_0', 'bogie_4_0');
  return n;
};
