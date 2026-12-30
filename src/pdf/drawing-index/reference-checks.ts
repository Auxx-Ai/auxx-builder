/**
 * References to sheets the project does not have (RY20, `unresolved-reference` of
 * `get_index_issues`): the index keeps each page's references naming no sheet it knew
 * (`DocumentIndex.references`, `unresolvedReferences`); here they are checked against every sheet
 * of the project's drawings and its register, so a reference to another member's sheet is no
 * check. A series ("S300 SHEET SERIES") is missing only when no sheet starts with its prefix ("S3").
 * One check per page and sheet (or series) named. Pure.
 */
import type { ProjectSheet } from '../../persistence/project-register'
import { foldSheetNumber } from '../drawing/title-block'
import { referenceResolves } from './callout-resolver'
import { type IndexCheck, IndexScope } from './elements'
import type { DocumentIndex } from './index-view'
import type { SetFinding } from '../../persistence/set-findings'

const centre = (box: { minX: number; minY: number; maxX: number; maxY: number }) => ({
  x: (box.minX + box.maxX) / 2,
  y: (box.minY + box.maxY) / 2,
})

/** The checks of references naming no sheet of the project (see the file comment). */
export function referenceChecks(
  indexes: readonly DocumentIndex[],
  options: { findings?: readonly SetFinding[]; register?: readonly ProjectSheet[] } = {},
): IndexCheck[] {
  const numbers = [
    ...new Set(
      [
        ...indexes.flatMap((index) => (index.sheets ?? []).map((sheet) => sheet.sheetNumber)),
        ...(options.register ?? []).map((sheet) => sheet.number),
      ]
        .filter((number): number is string => !!number?.trim())
        .map(foldSheetNumber),
    ),
  ]
  const scope = new IndexScope(indexes, options.findings ?? [])
  const checks: IndexCheck[] = []
  const seen = new Set<string>()
  for (const index of indexes)
    for (const reference of index.references ?? []) {
      if (referenceResolves(numbers, reference.sheet, reference.series)) continue
      const named = reference.series ?? foldSheetNumber(reference.sheet)
      const id = `unresolved-reference:${index.documentId}:${reference.pageId}:${named}`
      if (seen.has(id)) continue
      seen.add(id)
      const atMm = centre(reference.boxMm)
      const check: IndexCheck = {
        id,
        kind: 'unresolved-reference',
        text: reference.series
          ? `“${reference.text}” names the ${reference.series} series: no sheet of the project starts with ${reference.series}`
          : `“${reference.text}” names sheet ${reference.sheet}: no sheet of the project is ${reference.sheet}`,
        documentId: index.documentId,
        pageId: reference.pageId,
        atMm,
        boxMm: reference.boxMm,
        entryIds: [reference.id],
      }
      if (scope.exclusionAt(check)) continue
      checks.push(check)
    }
  return checks
}
