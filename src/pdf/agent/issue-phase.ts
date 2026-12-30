/**
 * The drawing phase the title blocks suggest (RY14): each sheet's issue line as the drawing index
 * read it (`SheetRead.issue`, "ISSUE 1 10/20/26 100% DD") mapped to a phase (`phaseOfIssueText`),
 * and where it differs from the register's issue of the sheet ("100SD") an `issueMismatch`.
 * `get_project` sums the sheets (`titleBlockPhase`); `list_register { titleBlock }` gives each
 * sheet's. Pure.
 */
import { type DrawingPhase, phaseOfIssueText } from '../../guides/phase'

/** Whether the register's issue name and the title block's issue line name different phases. */
export function issueMismatchOf(
  registerIssue: string | null | undefined,
  titleBlockIssue: string | null | undefined,
): boolean {
  const issued = phaseOfIssueText(registerIssue)
  const read = phaseOfIssueText(titleBlockIssue)
  return !!issued && !!read && issued !== read
}

/** What `get_project` says of the title blocks' phase. */
export interface TitleBlockPhase {
  /** The phase most sheets' issue lines name, or null when none names one. */
  suggestedPhase: DrawingPhase | null
  /** Every sheet whose issue line was read names `suggestedPhase` (and some were). */
  agree: boolean
  /** Sheets whose title block names a phase, of `sheets`. */
  read: number
  sheets: number
  /** The phases named, with how many sheets name each, most first. */
  phases: { phase: DrawingPhase; sheets: number; text: string }[]
  /** Sheets whose register issue names another phase than their title block. */
  issueMismatch: number
}

/**
 * The title blocks' phase over `sheets` (each its title block's issue line, and the register's
 * issue name where the sheet is in a register); null when no sheet was read.
 */
export function titleBlockPhaseOf(
  sheets: readonly { issue: string | null | undefined; registerIssue?: string | null }[],
): TitleBlockPhase | null {
  if (!sheets.length) return null
  const counts = new Map<DrawingPhase, { sheets: number; text: string }>()
  let read = 0
  let mismatch = 0
  for (const sheet of sheets) {
    const phase = phaseOfIssueText(sheet.issue)
    if (phase) {
      read++
      const count = counts.get(phase)
      if (count) count.sheets++
      else counts.set(phase, { sheets: 1, text: sheet.issue!.trim() })
    }
    if (issueMismatchOf(sheet.registerIssue, sheet.issue)) mismatch++
  }
  const phases = [...counts]
    .map(([phase, count]) => ({ phase, ...count }))
    .sort((a, b) => b.sheets - a.sheets)
  return {
    suggestedPhase: phases[0]?.phase ?? null,
    agree: phases.length === 1 && read === sheets.length,
    read,
    sheets: sheets.length,
    phases,
    issueMismatch: mismatch,
  }
}
