/**
 * The overlap question of a new Area: which existing Areas a lone new Area draft overlaps, and the
 * confirmation's wording the app shows before `commitMarkupDrafts` subtracts it from them. Pure: no
 * React, no three.js.
 */
import { overlappingAreaIds } from '../commands/area-subtract'
import type { PdfMeasureRegionGeometry } from '../model/measurement'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import type { PdfMarkupDraft, PdfToolCommitEnv } from './common'

/** What the overlap question shows. */
export interface PdfAreaOverlapQuestion {
  /** How many Areas the new one overlaps. */
  count: number
  /** Their conditions' names, each once, in the document's order. */
  conditions: string[]
}

/** The confirmation's wording for the app. */
export function areaOverlapPrompt(question: PdfAreaOverlapQuestion): {
  title: string
  description: string
  confirmText: string
  cancelText: string
} {
  const areas = question.count === 1 ? 'an Area' : `${question.count} Areas`
  const names = question.conditions.map((name) => `“${name}”`).join(', ')
  return {
    title: 'Overlapping area',
    description: `The new Area overlaps ${areas} of ${names}. Subtract it from ${question.count === 1 ? 'that Area' : 'them'} so the regions do not overlap? An Area it covers whole is deleted. Both are one undo step.`,
    confirmText: 'Subtract',
    cancelText: 'Keep overlap',
  }
}

/**
 * The overlap question of a lone new Area draft, or null. A shape a seam will cut is asked about
 * piece by piece, each on its own sheet, as that is where it will be subtracted.
 */
export function areaOverlapQuestion(
  env: PdfToolCommitEnv,
  drafts: readonly PdfMarkupDraft[],
): PdfAreaOverlapQuestion | null {
  if (drafts.length !== 1 || drafts[0].kind !== 'measure-area') return null
  const draft = drafts[0]
  const seam = env.areaPieces?.(draft) ?? null
  const document = seam?.document ?? (env.document ? env.document() : env.history()?.document)
  if (!document) return null
  const typeId = draft.measurement?.typeId ?? defaultMeasurementTypeId('measure-area')
  const pieces = seam?.pieces ?? [
    { pageId: draft.pageId, loops: (draft.geometry as PdfMeasureRegionGeometry).loops },
  ]
  const ids = [
    ...new Set(pieces.flatMap((piece) => overlappingAreaIds(document, { ...piece, typeId }))),
  ]
  if (!ids.length) return null
  const wanted = new Set(ids)
  const conditions: string[] = []
  for (const markup of document.records.markups) {
    if (!wanted.has(markup.id) || markup.kind !== 'measure-area') continue
    const name =
      document.records.measurementTypes.find((type) => type.id === markup.typeId)?.name ?? 'Default'
    if (!conditions.includes(name)) conditions.push(name)
  }
  return { count: ids.length, conditions }
}
