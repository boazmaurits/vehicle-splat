import type { Warning } from './layout';

type Step = Warning['step'];

/** Path pattern -> the step that fixes it and a plain sentence; the first match wins. */
const RULES: { re: RegExp; step: Step; text: string; when?: (message: string) => boolean }[] = [
  { re: /^sections\.\d+\.doors\b/, step: 'nose', text: 'A door reaches into the nose taper; shorten the nose or move the door.', when: (m) => /nose/.test(m) },
  { re: /^sections\.\d+\.doors\b/, step: 'layout', text: 'A door is not valid; check its edges in the layout.' },
  { re: /^sections\.\d+\.nose\b/, step: 'nose', text: 'The nose is not valid.' },
  { re: /^crossSection\b/, step: 'front', text: "The cross-section does not match the vehicle's width or height." },
  { re: /^sections\.\d+\.lights\b/, step: 'planes', text: 'A lamp is not valid.' },
  { re: /^sections\.\d+\.signs\b/, step: 'planes', text: 'A sign is not valid.' },
  { re: /^sections\.\d+\.fleetNumbers\b/, step: 'planes', text: 'A fleet number is not valid.' },
  { re: /^sections\.\d+\.runningGear\b/, step: 'layout', text: 'A bogie is not valid; check the bogie guides.' },
  { re: /^sections\.\d+\.pantograph\b/, step: 'layout', text: 'The pantograph is not valid.' },
  { re: /^sections(\.\d+(\.length)?)?$/, step: 'layout', text: 'The section lengths do not fit the vehicle length; check the joints.' },
  { re: /^specs\b/, step: 'layout', text: "The vehicle's size is not valid." },
  { re: /^jointGap\b/, step: 'layout', text: 'The joint gap is not valid; check the joints.' },
];

/** A schema validation issue as a warning: the step that fixes it, a plain sentence, then the detail. */
export function validationIssue(path: string, message: string): Warning {
  const r = RULES.find((x) => x.re.test(path) && (!x.when || x.when(message)));
  const detail = path ? `${path}: ${message}` : message;
  return { code: 'validation', step: r?.step ?? 'check', message: `${r?.text ?? 'The type is not valid.'} (${detail})` };
}

/** A rig-builder warning (a plane that found no shell surface) as a warning for the planes step. */
export function rigIssue(message: string): Warning {
  return {
    code: 'rig',
    step: 'planes',
    message: `A lamp, sign or fleet number plane misses the vehicle body; move its rectangle onto the body. (${message})`,
  };
}
