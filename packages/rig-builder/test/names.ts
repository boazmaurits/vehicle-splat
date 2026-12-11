export const contractNames = (): string[] => {
  const n: string[] = ['vehicle', 'sign_front', 'fleet_0', 'fleet_1', 'pantograph', 'panto_lower', 'panto_upper', 'panto_head'];
  for (let i = 0; i < 5; i++) n.push(`body_${i}`, `shell_${i}`, `floor_${i}`, `interior_${i}`);
  for (let j = 0; j < 4; j++) n.push(`bellows_${j}`);
  for (let k = 1; k <= 6; k++) n.push(`door_L${k}`, `door_R${k}`, `door_L${k}_leaf_0`, `door_R${k}_leaf_1`);
  n.push('bogie_0_0', 'bogie_2_0', 'bogie_4_0');
  return n;
};
