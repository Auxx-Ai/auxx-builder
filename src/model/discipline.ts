/**
 * Disciplines: the Set list of PDF set members and a design's optional `discipline`, informational,
 * shown in the design list, the Links dialog and Manage Links. A design takes the Set list only, so
 * Sets and designs share names (DLKD5 as the owner changed it November 19: no `lift` value;
 * `LINKED_REFERENCES_SCHEMA` cleared a saved one). Pure, no imports, so model and persistence
 * modules read it at load time.
 */

/**
 * The saved values, in the order the Set panel lists them: set schema 5's eight disciplines in
 * their order first (architectural, structural, civil, mechanical, electrical, plumbing, fire
 * protection, landscape), then the other disciplines of the National CAD Standard's Uniform Drawing
 * System in its order (general, life safety, hazardous materials, …, operations; project schema 19,
 * VS11), `other` last for a prefix outside it. A value is the UDS name of `udsDisciplineOf` with
 * hyphens for spaces (`fire alarm` → `fire-alarm`).
 */
export const SET_DISCIPLINES = [
  'architectural',
  'structural',
  'civil',
  'mechanical',
  'electrical',
  'plumbing',
  'fire-protection',
  'landscape',
  'general',
  'life-safety',
  'hazardous-materials',
  'survey',
  'geotechnical',
  'interiors',
  'equipment',
  'fire-alarm',
  'process',
  'distributed-energy',
  'telecommunications',
  'resource',
  'contractor',
  'operations',
  'other',
] as const

export type SetDiscipline = (typeof SET_DISCIPLINES)[number]

export const SET_DISCIPLINE_LABELS: Readonly<Record<SetDiscipline, string>> = {
  architectural: 'Architectural',
  structural: 'Structural',
  civil: 'Civil',
  mechanical: 'Mechanical',
  electrical: 'Electrical',
  plumbing: 'Plumbing',
  'fire-protection': 'Fire protection',
  landscape: 'Landscape',
  general: 'General',
  'life-safety': 'Life safety',
  'hazardous-materials': 'Hazardous materials',
  survey: 'Survey',
  geotechnical: 'Geotechnical',
  interiors: 'Interiors',
  equipment: 'Equipment',
  'fire-alarm': 'Fire alarm',
  process: 'Process',
  'distributed-energy': 'Distributed energy',
  telecommunications: 'Telecommunications',
  resource: 'Resource',
  contractor: 'Contractor',
  operations: 'Operations',
  other: 'Other',
}

export const isSetDiscipline = (value: unknown): value is SetDiscipline =>
  typeof value === 'string' && (SET_DISCIPLINES as readonly string[]).includes(value)

/** A design's discipline values (DLKD5): the Set list. */
export const DESIGN_DISCIPLINES = SET_DISCIPLINES

export type DesignDiscipline = SetDiscipline

export const DESIGN_DISCIPLINE_LABELS: Readonly<Record<DesignDiscipline, string>> =
  SET_DISCIPLINE_LABELS

export const isDesignDiscipline = (value: unknown): value is DesignDiscipline =>
  typeof value === 'string' && (DESIGN_DISCIPLINES as readonly string[]).includes(value)
