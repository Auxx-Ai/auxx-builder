/**
 * What a framing member of each role (`JoistRole`, src/model/framing.ts) is called, in US English.
 * In config so both the design side and the Estimator (through
 * `src/agent/core/framing-record-kind.ts`) read one table without a folder cycle. No imports.
 * A wall's header and a floor's read the same, so a cut list adds them up.
 */
export const FRAMING_ROLE_LABELS = {
  joist: 'Joist',
  rafter: 'Rafter',
  rim: 'Rim joist',
  band: 'Band joist',
  header: 'Header',
  trimmer: 'Trimmer',
  tail: 'Tail joist',
  added: 'Added joist',
  blocking: 'Blocking',
  stud: 'Stud',
  plate: 'Plate',
  king: 'King stud',
  jack: 'Jack stud',
  'header-wall': 'Header',
  'rough-sill': 'Rough sill',
  cripple: 'Cripple stud',
  valley: 'Valley rafter',
  'sill-plate': 'Sill plate',
  track: 'Track',
  ridge: 'Ridge',
  hip: 'Hip rafter',
  'flat-edge': 'Break',
  'sub-fascia': 'Sub-fascia',
  lookout: 'Lookout',
  barge: 'Barge rafter',
  purlin: 'Purlin',
  ledger: 'Ledger',
  hub: 'Hub',
  ring: 'Ring',
} as const
export type FramingRoleKey = keyof typeof FRAMING_ROLE_LABELS
