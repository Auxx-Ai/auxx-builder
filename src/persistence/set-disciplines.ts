/**
 * Disciplines of set members (agent documents plan; owner decision 6 of October 15): a fixed list
 * with Other, saved on a member as `discipline` (set schema 5), guessed from the sheet numbers of a
 * PDF when it is added to a set and correctable in the Set panel. Agents ask for "the structural
 * sheets" by discipline instead of by file name. A new value is a project schema step: project
 * schema 19 took the list to the full UDS list, so a fire-alarm or interiors file no longer reads
 * Other; a member of a mixed PDF also saves all its disciplines (`ProjectMember.disciplines`,
 * `memberDisciplinesOf`). Pure.
 */

// The Set list moved to `model/discipline.ts`, where designs read it too; re-exported here
// unchanged so the Set code keeps its imports.
import {
  isSetDiscipline,
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
  type SetDiscipline,
} from '../model/discipline'
export { isSetDiscipline, SET_DISCIPLINE_LABELS, SET_DISCIPLINES, type SetDiscipline }

/**
 * Disciplines by sheet number designator (the National CAD Standard's Uniform Drawing System), by
 * their UDS names: the two-letter designators first ("SK" a sketch, not structural; "LS" life
 * safety, not landscape; "CS" a cover sheet, not civil; "IN" the drawing index, general rather than
 * interiors), then the one-letter ones. Kept here (not
 * in `src/pdf/drawing-index/passes.ts`, which reads it for `disciplineOf`) so a member's discipline
 * and the drawing index's agree.
 */
export const UDS_DESIGNATORS: ReadonlyMap<string, string> = new Map([
  ['FP', 'fire protection'],
  ['FA', 'fire alarm'],
  ['LS', 'life safety'],
  ['CS', 'general'],
  ['SK', 'sketch'],
  ['ID', 'interiors'],
  // "IN-001" is a set's drawing index (Binding 1A's "IN-" sheets), not UDS interiors furnishings.
  ['IN', 'general'],
  ['G', 'general'],
  ['H', 'hazardous materials'],
  ['V', 'survey'],
  ['B', 'geotechnical'],
  ['C', 'civil'],
  ['L', 'landscape'],
  ['S', 'structural'],
  ['A', 'architectural'],
  ['I', 'interiors'],
  ['Q', 'equipment'],
  ['F', 'fire protection'],
  ['P', 'plumbing'],
  ['D', 'process'],
  ['M', 'mechanical'],
  ['E', 'electrical'],
  ['W', 'distributed energy'],
  ['T', 'telecommunications'],
  ['R', 'resource'],
  ['X', 'other'],
  ['Z', 'contractor'],
  ['O', 'operations'],
])

/**
 * UDS modifier letters (a designator's second letter) per discipline letter: "AD" architectural
 * demolition, "EP" electrical power, "MH" mechanical HVAC. Every discipline takes D (demolition), S
 * (site) and the user-defined J and K (`UDS_COMMON_MODIFIERS`). Any other second letter makes a
 * prefix of its own ("AV" audiovisual), which no discipline names. The one table for members'
 * disciplines, the drawing index and a volume's split.
 */
const UDS_MODIFIERS: Readonly<Record<string, string>> = {
  G: 'CIR',
  C: 'GPTU',
  L: 'IP',
  S: 'BF',
  A: 'EFGI',
  I: 'F',
  F: 'AX',
  P: 'PQ',
  M: 'HIP',
  E: 'ILPTY',
  T: 'ACIMNTY',
}
const UDS_COMMON_MODIFIERS = 'DSJK'

/**
 * The UDS name of a sheet number's designator ("S2.09" structural, "FP-101" fire protection, "SK-1"
 * sketch); null without letters or for letters the table lacks. A designator it does not know of up
 * to three letters names the discipline of its first letter when its second letter is a UDS
 * modifier of it; another second letter is a prefix of its own (null).
 */
export function udsDisciplineOf(sheetNumber: string | null | undefined): string | null {
  if (!sheetNumber) return null
  const letters = /^([A-Z]+)/.exec(sheetNumber.trim().toUpperCase())?.[1]
  if (!letters) return null
  const whole = UDS_DESIGNATORS.get(letters)
  if (whole) return whole
  if (letters.length > 3) return null
  const modifier = letters[1]
  const known =
    UDS_COMMON_MODIFIERS.includes(modifier) || !!UDS_MODIFIERS[letters[0]]?.includes(modifier)
  return known ? (UDS_DESIGNATORS.get(letters[0]) ?? null) : null
}

/**
 * A UDS name (`udsDisciplineOf`) on the list: hyphens for spaces where the list has it, `other`
 * where it does not (a sketch).
 */
function setDisciplineOfUds(name: string): SetDiscipline {
  const value = name.replace(/ /g, '-')
  return isSetDiscipline(value) ? value : 'other'
}

/** Words a file name may carry when its sheets have no numbers ("100CD Structural.pdf"). */
const WORDS: readonly [RegExp, SetDiscipline][] = [
  [/architect|\barch\b/i, 'architectural'],
  [/structur/i, 'structural'],
  [/\bcivil/i, 'civil'],
  [/mechanic|hvac/i, 'mechanical'],
  [/electric/i, 'electrical'],
  [/plumb/i, 'plumbing'],
  [/fire alarm/i, 'fire-alarm'],
  [/life safety/i, 'life-safety'],
  [/fire/i, 'fire-protection'],
  [/interior/i, 'interiors'],
  [/telecom/i, 'telecommunications'],
  [/\bgeneral\b|\bcover\b/i, 'general'],
  [/landscap/i, 'landscape'],
]

/**
 * The discipline a sheet number names by its letter prefix, `other` for another letter prefix, or
 * null for a number without one ("3", a page number).
 */
export function sheetNumberDiscipline(sheetNumber: string): SetDiscipline | null {
  const match = /^\s*([A-Za-z]{1,3})[-\s._]?\d/.exec(sheetNumber)
  if (!match) return null
  const uds = udsDisciplineOf(match[1])
  return uds ? setDisciplineOfUds(uds) : 'other'
}

/** General, then Other, name a member only when no other discipline does (a set's cover sheets). */
const fallbackRank = (discipline: SetDiscipline) =>
  discipline === 'other' ? 2 : discipline === 'general' ? 1 : 0

/**
 * The distinct disciplines of a member's sheet numbers (`sheetNumberDiscipline`), the most
 * frequent first (ties: the one whose sheet comes first), then General, then Other; for
 * a mixed volume's `disciplines` and the Set panel's "Architectural + 2" (VS11). Empty without a
 * numbered sheet.
 */
export function memberDisciplinesOf(sheetNumbers: readonly string[]): SetDiscipline[] {
  const counts = new Map<SetDiscipline, number>()
  for (const sheet of sheetNumbers) {
    const discipline = sheetNumberDiscipline(sheet)
    if (discipline) counts.set(discipline, (counts.get(discipline) ?? 0) + 1)
  }
  // A Map keeps first-seen order, and the sort is stable.
  return [...counts.keys()].sort(
    (a, b) => fallbackRank(a) - fallbackRank(b) || counts.get(b)! - counts.get(a)!,
  )
}

/**
 * The discipline of a member from its sheet numbers: the first of `memberDisciplinesOf` (the most
 * frequent, General and then Other only when no other discipline has a sheet); without numbered
 * sheets, from the file name (its own sheet number, then a word such as "Structural"). Null when
 * nothing tells.
 */
export function guessDiscipline(input: {
  sheetNumbers?: readonly string[]
  fileName?: string
}): SetDiscipline | null {
  const fromSheets = memberDisciplinesOf(input.sheetNumbers ?? [])[0]
  if (fromSheets) return fromSheets
  const name = input.fileName?.trim()
  if (!name) return null
  const fromName = sheetNumberDiscipline(name)
  if (fromName && fromName !== 'other') return fromName
  for (const [pattern, discipline] of WORDS) if (pattern.test(name)) return discipline
  return null
}

/**
 * A discipline an agent or a filter names: a saved value, a label ("Fire protection") or a sheet
 * prefix ("S", "FP-", "FA"), case-insensitive; null when it names none.
 */
export function parseDiscipline(text: string): SetDiscipline | null {
  const value = text.trim().toLowerCase()
  if (!value) return null
  for (const discipline of SET_DISCIPLINES)
    if (
      discipline === value ||
      SET_DISCIPLINE_LABELS[discipline].toLowerCase() === value ||
      discipline.replace(/-/g, ' ') === value
    )
      return discipline
  const prefix = value.replace(/-$/, '').toUpperCase()
  if (!/^[A-Z]{1,2}$/.test(prefix)) return null
  const uds = UDS_DESIGNATORS.get(prefix)
  return uds ? setDisciplineOfUds(uds) : null
}

/**
 * How a member's disciplines read in the Set panel and on Project Home (VS11): its discipline,
 * with "+ N" for the other disciplines of a mixed PDF ("Architectural + 2"); the first of
 * `disciplines` when it has no discipline of its own; null with neither.
 */
export function memberDisciplineText(member: {
  discipline?: SetDiscipline
  disciplines?: readonly SetDiscipline[]
}): string | null {
  const main = member.discipline ?? member.disciplines?.[0]
  if (!main) return null
  const others = (member.disciplines ?? []).filter((each) => each !== main).length
  return others ? `${SET_DISCIPLINE_LABELS[main]} + ${others}` : SET_DISCIPLINE_LABELS[main]
}

/** Every discipline of a member, by label, its own first ("Architectural, Structural, General"). */
export function memberDisciplineNames(member: {
  discipline?: SetDiscipline
  disciplines?: readonly SetDiscipline[]
}): string[] {
  const all = new Set<SetDiscipline>()
  if (member.discipline) all.add(member.discipline)
  for (const each of member.disciplines ?? []) all.add(each)
  return [...all].map((each) => SET_DISCIPLINE_LABELS[each])
}
