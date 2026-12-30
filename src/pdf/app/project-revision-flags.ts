/**
 * The revision flags of a project view (`revisionFlagsOf`) as the project tab shows them: one row
 * per sheet and kind, with the markups it covers.
 *
 * - `stays`: markups left on an earlier revision (the alignment failed, is not made yet, or a
 *   calibration would collide). **Align…** confirms the alignment of revision `at` by hand. Records
 *   left over (`left-over`) on a page that is no longer a revision of their sheet get no Align…
 *   (there is nothing to align), nor do markups a Delete of an issue moved unchanged for want of an
 *   alignment (`unaligned`, IO18, this session only).
 * - `poor`: markups shown through an alignment found but poor. **Check alignment** opens the same
 *   dialog on the sheet's current revision.
 * - `changed`: markups drawn on an earlier revision over an area Compare found changed
 *   ("Drawing changed here (Bulletin 3)").
 *
 * A calibration that would collide (`stays`, `conflict`) is a scale, not a markup: its row names
 * the scale ("S-201: scale 1/4″ = 1′-0″ · Detail 5 stays on the earlier revision"), read from the
 * view's calibrations (`formatScaleName`).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { formatScaleName } from '../measure/format'
import type { PdfDocument } from '../model/document'
import { type RevisionFlag, revisionFlagsOf } from '../store/project-alignment'

export interface RevisionFlagRow {
  kind: RevisionFlag['kind']
  sheetId: string
  /** The sheet's number, else its id. */
  number: string
  /**
   * The revision whose alignment to confirm (`stays`: `at`; `poor`: the current revision); null
   * for `changed` and left over.
   */
  pageId: string | null
  /** `stays`: why. */
  reason?: 'failed' | 'pending' | 'conflict' | 'left-over' | 'unaligned'
  /** `changed`: the issue's name. */
  issue?: string
  /** `changed`: the issue's id (the Changes tile's dropdown narrows by it). */
  issueId?: string
  /** `stays` `conflict`: the calibrations' scale names, in the order of `markupIds`. */
  scales?: string[]
  markupIds: string[]
}

const KIND_ORDER: Readonly<Record<RevisionFlag['kind'], number>> = { stays: 0, poor: 1, changed: 2 }

/** The rows of `view`'s flags (see the file comment), stays first, then by sheet number. */
export function revisionFlagRows(
  view: PdfDocument,
  project: ProjectDocument | null,
): RevisionFlagRow[] {
  const flags = revisionFlagsOf(view)
  if (!flags.size) return []
  const sheets = new Map((project?.sheets ?? []).map((sheet) => [sheet.id, sheet]))
  const issues = new Map((project?.issues ?? []).map((issue) => [issue.id, issue.name]))
  const rows = new Map<string, RevisionFlagRow>()
  for (const [markupId, list] of flags) {
    for (const flag of list) {
      const key =
        flag.kind === 'stays'
          ? flag.reason === 'left-over' || flag.reason === 'unaligned'
            ? `${flag.reason}|${flag.sheetId}`
            : `stays|${flag.sheetId}|${flag.at}`
          : flag.kind === 'changed'
            ? `changed|${flag.sheetId}|${flag.issueId}`
            : `poor|${flag.sheetId}`
      let row = rows.get(key)
      if (!row) {
        const sheet = sheets.get(flag.sheetId)
        row = {
          kind: flag.kind,
          sheetId: flag.sheetId,
          number: sheet?.number || flag.sheetId,
          pageId:
            flag.kind === 'stays'
              ? flag.reason === 'left-over' || flag.reason === 'unaligned'
                ? null
                : flag.at
              : flag.kind === 'poor'
                ? (sheet?.revisions.at(-1)?.pageId ?? null)
                : null,
          ...(flag.kind === 'stays' ? { reason: flag.reason } : {}),
          ...(flag.kind === 'changed'
            ? { issue: issues.get(flag.issueId) ?? 'a later issue', issueId: flag.issueId }
            : {}),
          markupIds: [],
        }
        rows.set(key, row)
      }
      if (!row.markupIds.includes(markupId)) row.markupIds.push(markupId)
    }
  }
  const calibrations = new Map(
    (view.records?.calibrations ?? []).map((calibration) => [calibration.id, calibration]),
  )
  for (const row of rows.values())
    if (row.kind === 'stays' && row.reason === 'conflict')
      row.scales = row.markupIds.flatMap((id) => {
        const calibration = calibrations.get(id)
        return calibration ? [formatScaleName(calibration)] : []
      })
  return [...rows.values()].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.number.localeCompare(b.number, undefined, { numeric: true }),
  )
}

const markups = (n: number) => (n === 1 ? '1 markup' : `${n} markups`)

/** The row's text. */
export function revisionFlagText(row: RevisionFlagRow): string {
  const n = row.markupIds.length
  const count = markups(n)
  const verb = (one: string, many: string) => (n === 1 ? one : many)
  if (row.kind === 'stays' && row.reason === 'left-over')
    return `${row.number}: ${count} left over from a revision no longer in the register.`
  if (row.kind === 'stays' && row.reason === 'unaligned')
    return `${row.number}: ${count} ${verb('was', 'were')} moved from a deleted issue without an alignment: check ${verb('its', 'their')} place.`
  if (row.kind === 'stays' && row.reason === 'conflict' && row.scales?.length) {
    const many = row.scales.length > 1
    return `${row.number}: ${many ? 'scales' : 'scale'} ${row.scales.join(', ')} ${many ? 'stay' : 'stays'} on the earlier revision (a scale there would collide).`
  }
  if (row.kind === 'stays') {
    const stay = `${row.number}: ${count} ${verb('stays', 'stay')} on the earlier revision`
    return row.reason === 'conflict'
      ? `${stay} (a scale there would collide).`
      : row.reason === 'failed'
        ? `${stay}: the alignment failed.`
        : `${stay}: not aligned yet.`
  }
  if (row.kind === 'poor')
    return `${row.number}: check alignment (${count} ${verb('follows', 'follow')} a poor fit).`
  return `${row.number}: drawing changed here (${row.issue}) under ${count}.`
}
