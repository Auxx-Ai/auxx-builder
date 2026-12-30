/**
 * What a cloud project's Reviewer may change on a sheet, shared by the app's edit gate
 * (`src/pdf/commands/reviewer.ts`) and the Worker's `sheets/save`, which has no PDF types to read
 * them with. Pure.
 */

/** A markup as far as this rule reads it. */
export interface ReviewedMarkup {
  id: string
  kind: string
}

/**
 * The markup kinds a reviewer draws, changes and deletes: the plain markups. Not measurements
 * (takeoff), zones, links (Batch Link, the drawing index) or images (organization files a
 * reviewer cannot upload).
 */
export const REVIEWER_MARKUP_KINDS: ReadonlySet<string> = new Set([
  'pen',
  'highlighter',
  'text-markup',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'text-box',
  'callout',
  'note',
  'stamp',
])

/** On any other markup a reviewer changes only these (a comment, a status). */
const REVIEW_FIELDS = new Set(['comments', 'statusId', 'modifiedAt'])

export const sameReviewValue = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** `value` without the fields of `skip` (for comparing). */
function without(value: object, skip: ReadonlySet<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) if (!skip.has(key)) out[key] = field
  return out
}

/**
 * Whether going from markups `before` to `after` is a reviewer's: every markup added, removed or
 * changed is of `REVIEWER_MARKUP_KINDS` (before and after), or keeps everything but its comments
 * and status. A new order (Arrange) is allowed.
 */
export function reviewerMayChangeMarkups(
  before: readonly ReviewedMarkup[],
  after: readonly ReviewedMarkup[],
): boolean {
  if (before === after) return true
  const old = new Map(before.map((markup) => [markup.id, markup]))
  const next = new Map(after.map((markup) => [markup.id, markup]))
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(id)
    const b = next.get(id)
    if (a === b || (a && b && sameReviewValue(a, b))) continue
    const plain =
      (!a || REVIEWER_MARKUP_KINDS.has(a.kind)) && (!b || REVIEWER_MARKUP_KINDS.has(b.kind))
    if (plain) continue
    if (!a || !b || !sameReviewValue(without(a, REVIEW_FIELDS), without(b, REVIEW_FIELDS)))
      return false
  }
  return true
}

const isObject = (value: unknown): value is ReviewedMarkup =>
  typeof value === 'object' && value !== null

/**
 * The Worker's half of the rule, over one sheet's records as they are saved in the cloud (`before`
 * null: it has none): the scales stay, and every markup that is not a plain one changes only its
 * comments and status. Markups are not judged across a `pdfSchemaVersion` step, as opening a sheet
 * may rewrite them, and a plain markup of someone else cannot be told from the Reviewer's own, which
 * they may change and delete: that stays the app's to keep to (no Keep mine for a Reviewer).
 */
export function reviewerMayChangeSheetRecords(
  before: Readonly<Record<string, unknown>> | null,
  after: Readonly<Record<string, unknown>>,
): boolean {
  if (!Array.isArray(after.markups) || !after.markups.every(isObject)) return false
  if (!sameReviewValue(before?.calibrations ?? [], after.calibrations ?? [])) return false
  if (before && before.pdfSchemaVersion !== after.pdfSchemaVersion) return true
  const old = Array.isArray(before?.markups) ? before.markups.filter(isObject) : []
  return reviewerMayChangeMarkups(old, after.markups)
}
