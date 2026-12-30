/**
 * The bar's line about the sheet in view ("Bulletin review" 2): on the current revision of a sheet
 * its latest issue changed, what the issue did ("Rev 3 (Bulletin 3): 4 changes",
 * `latestSheetChange`), the **takeoff hint** (the conditions with markups on a changed area: "Gyp
 * board Type A, Ceilings ACT on changed areas", with those markups to select), and the narrative's
 * lines and cross-check note (`issueNarrative`). Passive: nothing in it asks to be reviewed or
 * dismissed (SR4), and no quantity is given (SR3, SR10). Pure.
 *
 * The hint's markups are the view's takeoff markups on the page (as shown on the current revision,
 * moved ones included) whose geometry touches a region's `newerMm` (`markupsOnChangedAreas`, the
 * precise overlap of `SR-2`), and those the view flags `changed` for the issue (drawn on an earlier
 * revision, among them the ones that stayed there, tested against `olderMm`), so the bar and the
 * flag rows agree.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { type IssueCompareRegion, revisionLabel } from '../../persistence/project-register'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { issueNarrative, narrativeNoteText } from '../project/issue-narrative'
import { latestSheetChange, type SheetChange } from '../project/sheet-changes'
import { revisionFlagsOf } from '../store/project-alignment'
import { markupsOnChangedAreas } from '../takeoff/markup-in-area'

/** The takeoff hint: the conditions on changed areas, and their markups. */
export interface TakeoffHint {
  /** "Gyp board Type A, Ceilings ACT on changed areas". */
  text: string
  conditions: readonly string[]
  markupIds: readonly string[]
}

export interface SheetChangeLine {
  sheetId: string
  /** "Rev 3 (Bulletin 3): 4 changes". */
  text: string
  change: SheetChange
  /** The narrative's lines naming the sheet; empty without a narrative. */
  narrative: readonly string[]
  /** The narrative's cross-check note, or null. */
  note: string | null
  takeoff: TakeoffHint | null
}

/** What the issue did, after the revision and issue: "4 changes", "new sheet", "comparing". */
export function sheetChangeCountText(change: SheetChange): string {
  switch (change.status) {
    case 'new':
      return 'new sheet'
    case 'comparing':
      return 'comparing'
    case 'reissued':
      return 'named in narrative'
    case 'revised':
      return change.changes > 0
        ? `${change.changes} ${change.changes === 1 ? 'change' : 'changes'}`
        : 'changed'
  }
}

const hasCondition = (markup: PdfMarkup): markup is PdfMarkup & { typeId: string } =>
  'typeId' in markup && typeof markup.typeId === 'string' && !!markup.typeId

/** "A, B on changed areas" from condition names (in order, once each). */
export function takeoffHintText(conditions: readonly string[]): string {
  return `${conditions.join(', ')} on changed areas`
}

/**
 * The bar's line for page `pageId` of a project tab's `view` (see the file comment), or null when
 * the page is not a sheet's current revision its latest issue shows as changed.
 */
export function sheetChangeLine(
  project: Pick<ProjectDocument, 'sheets' | 'issues'> | null,
  view: PdfDocument | null,
  pageId: string | null,
): SheetChangeLine | null {
  if (!project || !pageId) return null
  const sheet = project.sheets?.find((each) => each.revisions.at(-1)?.pageId === pageId)
  if (!sheet) return null
  const change = latestSheetChange(project, sheet)
  if (!change?.shown) return null
  const narrative = issueNarrative(project, change.issue.id)
  const note = narrative.notes.get(sheet.id)
  return {
    sheetId: sheet.id,
    text: `${revisionLabel(sheet, change.revisionIndex)} (${change.issue.name}): ${sheetChangeCountText(change)}`,
    change,
    narrative: narrative.lines.get(sheet.id) ?? [],
    note: note ? narrativeNoteText(note, sheet.number) : null,
    takeoff: view ? takeoffHintOf(project, view, sheet.id, change) : null,
  }
}

function takeoffHintOf(
  project: Pick<ProjectDocument, 'sheets' | 'issues'>,
  view: PdfDocument,
  sheetId: string,
  change: SheetChange,
): TakeoffHint | null {
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  const older = sheet?.revisions[change.revisionIndex - 1]
  const result = older
    ? change.issue.compare?.find(
        (each) =>
          each.sheetId === sheetId &&
          each.newer.pageId === change.pageId &&
          each.older.pageId === older.pageId,
      )
    : undefined
  return stepTakeoffHint(view, {
    sheetId,
    issueId: change.issue.id,
    pageId: change.pageId,
    regions: result?.regions ?? [],
  })
}

/**
 * The takeoff hint of one step into a sheet's current revision `pageId` (the Changes tile's row;
 * the same reading as the bar's, see the file comment): the takeoff markups shown on the page over
 * the step's regions (`newerMm`), and those the view flags `changed` for the issue. Null: none.
 */
export function stepTakeoffHint(
  view: PdfDocument,
  step: {
    sheetId: string
    issueId: string
    pageId: string
    regions: readonly IssueCompareRegion[]
  },
): TakeoffHint | null {
  const { sheetId } = step
  const ids = new Set<string>()
  if (step.regions.length) {
    const shown = view.records.markups.filter(
      (markup) => markup.pageId === step.pageId && hasCondition(markup),
    )
    for (const hit of markupsOnChangedAreas(shown, step.regions, 'newer')) ids.add(hit.markupId)
  }
  for (const [markupId, flags] of revisionFlagsOf(view))
    if (
      flags.some(
        (flag) =>
          flag.kind === 'changed' && flag.sheetId === sheetId && flag.issueId === step.issueId,
      )
    )
      ids.add(markupId)
  if (!ids.size) return null
  const types = new Map(view.records.measurementTypes.map((type) => [type.id, type.name]))
  const conditions: string[] = []
  const markupIds: string[] = []
  for (const markup of view.records.markups) {
    if (!ids.has(markup.id) || !hasCondition(markup)) continue
    markupIds.push(markup.id)
    const name = types.get(markup.typeId)
    if (name && !conditions.includes(name)) conditions.push(name)
  }
  return conditions.length ? { text: takeoffHintText(conditions), conditions, markupIds } : null
}
