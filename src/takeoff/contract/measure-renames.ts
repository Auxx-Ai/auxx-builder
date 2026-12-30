/**
 * What renaming a choice or field of edges or holes does to the measures read by value (HF-0 item
 * 4), and to the tag reads of a choice field on objects (WE28). This folder imports nothing of
 * `src/`, so it holds its own copy of `src/project-records/hole-measures.ts`'s
 * `measureNameRenames`; a test holds them equal.
 */
export interface MeasuredField {
  name: string
  appliesTo?: string
  several?: string
  kind?: string
  choices?: readonly { id: string; name: string }[]
}

/** As `tagReadName` and `isTagReadField` (`src/project-records/tag-reads.ts`, WE28). */
const tagReadName = (field: string, choice: string) => `${field}: ${choice}`
const isTagReadField = (field: MeasuredField) =>
  (field.kind === undefined || field.kind === 'choice') &&
  (field.appliesTo === undefined || field.appliesTo === 'objects' || field.appliesTo === 'both')

/** As `tagReadRenames`: a choice field on objects' `F: C`. */
function tagReadRenames(before: MeasuredField, after: MeasuredField) {
  if (!isTagReadField(before) || !isTagReadField(after)) return []
  const out: { from: string; to: string }[] = []
  for (const was of before.choices ?? []) {
    const now = after.choices?.find((choice) => choice.id === was.id)
    if (!now) continue
    const from = tagReadName(before.name, was.name)
    const to = tagReadName(after.name, now.name)
    if (from !== to) out.push({ from, to })
  }
  return out
}

const HOLE_MEASURE_NAMES = ['Hole count', 'Hole area', 'Hole perimeter'] as const

export function measureNameRenames(
  before: MeasuredField,
  after: MeasuredField,
): { from: string; to: string }[] {
  const names = (field: MeasuredField, choice: string): string[] => {
    if (field.appliesTo === 'holes')
      return HOLE_MEASURE_NAMES.map((measure) => `${measure} · ${field.name}: ${choice}`)
    if (field.appliesTo === 'edges' || field.appliesTo === 'both')
      return [
        `Edge length · ${field.name}: ${choice}`,
        `${field.name} · ${choice} length`,
        `${field.name} · ${choice} side area`,
      ]
    return []
  }
  const out: { from: string; to: string }[] = []
  for (const was of before.choices ?? []) {
    const now = after.choices?.find((choice) => choice.id === was.id)
    if (!now || (now.name === was.name && before.name === after.name)) continue
    const from = names(before, was.name)
    const to = names(after, now.name)
    from.forEach((name, at) => {
      if (to[at] !== undefined && to[at] !== name) out.push({ from: name, to: to[at] })
    })
  }
  return [...out, ...tagReadRenames(before, after)]
}
