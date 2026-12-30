/**
 * A name for one value of a choice field, read as 1 or 0: `[Column work: Sack finish]` is 1 on a
 * row whose Column work is, or holds, Sack finish, and 0 on any other (blank too, and where the
 * field does not reach the family, U5). On the pattern of the measures by value
 * (`hole-measures.ts`, `Edge length · Edge type: Wall template`). Only names, so the PDF app, the
 * book, the unit check and the estimate link read them alike. Pure; imports nothing.
 *
 * Tags are the case the plan names; a single choice reads the same way (`[Mix: 4000 psi]`), as one
 * code path. A field of objects only: never a holes field, never one on edges alone. A field whose own
 * name holds the colon wins over a read of the same text (the readers ask for a field first).
 */

/** A field a tag read can name: its name, kind, reach and choices. */
export interface TagReadField {
  id: string
  name: string
  kind?: string
  appliesTo?: string
  several?: string
  choices?: readonly { id: string; name: string }[]
}

const fold = (name: string) =>
  name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*:\s*/g, ': ')
    .toLowerCase()

/** "Column work: Sack finish": the read of one value of a choice field. */
export const tagReadName = (field: string, choice: string): string => `${field}: ${choice}`

/** Whether `field` can be read by value: a choice field on objects (`objects`, `both` or absent). */
export const isTagReadField = (field: Pick<TagReadField, 'kind' | 'appliesTo'>): boolean =>
  (field.kind === undefined || field.kind === 'choice') &&
  (field.appliesTo === undefined || field.appliesTo === 'objects' || field.appliesTo === 'both')

/** What a tag read names: one choice of one field. */
export interface TagReadRef<F> {
  field: F
  choice: { id: string; name: string }
}

/**
 * What `name` reads among `fields`: a choice field on objects and one of its choices, matched folded
 * (case, spaces and the space after the colon aside). Null for any other name, a field that is gone
 * or a choice that is gone. The caller asks for a field of the name first.
 */
export function tagReadRef<F extends TagReadField>(
  fields: readonly F[] | undefined,
  name: string,
): TagReadRef<F> | null {
  if (!name.includes(':')) return null
  const key = fold(name)
  for (const field of fields ?? []) {
    if (!isTagReadField(field)) continue
    const head = fold(field.name)
    if (!key.startsWith(`${head}: `)) continue
    for (const choice of field.choices ?? [])
      if (fold(tagReadName(field.name, choice.name)) === key) return { field, choice }
  }
  return null
}

/**
 * The tag reads the pickers offer, in the list's order: every choice of every tags field on objects
 * (`several`). A single choice reads too (`tagReadRef`), but is not listed, so a picker stays short.
 */
export function tagReadNames(fields: readonly TagReadField[] | undefined): string[] {
  return tagReadEntries(fields).map((entry) => entry.name)
}

/** `tagReadNames` with the field and choice of each, for a picker's ids. */
export function tagReadEntries(
  fields: readonly TagReadField[] | undefined,
): { name: string; fieldId: string; choiceId: string }[] {
  return (fields ?? [])
    .filter((field) => isTagReadField(field) && !!field.several)
    .flatMap((field) =>
      (field.choices ?? []).map((choice) => ({
        name: tagReadName(field.name, choice.name),
        fieldId: field.id,
        choiceId: choice.id,
      })),
    )
}

/**
 * What the tag reads of `before` are called in `after`: a choice field on objects renamed, or one of
 * its choices (told by its id). `measureNameRenames` (both copies) adds these.
 */
export function tagReadRenames(
  before: Omit<TagReadField, 'id'>,
  after: Omit<TagReadField, 'id'>,
): { from: string; to: string }[] {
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

/** The words the pickers show beside a tag read. */
export const TAG_READ_HINT = '1 or 0'

/**
 * Whether a value of the field holds `choice`: a single choice's name, or one of a tags field's names,
 * folded. Blank, a number or rows hold nothing. Both formula readers ask this, so they read alike.
 */
export function tagValueHolds(value: unknown, choice: string): boolean {
  const key = fold(choice)
  const names = Array.isArray(value) ? value : [value]
  return names.some((each) => typeof each === 'string' && fold(each) === key)
}

/** A tag read's value: 1 where the value holds the choice, else 0. */
export const tagReadValue = (value: unknown, choice: string): number =>
  tagValueHolds(value, choice) ? 1 : 0
