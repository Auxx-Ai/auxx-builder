/**
 * Test fixtures for saved Visual Searches (not shipped): a two-sheet PDF with a second count
 * condition, a vector template and hits as the matcher gives them.
 */
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addMarkupsMutation } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup, createPdfDocument } from '../model/factory'
import { defaultMeasurementType } from '../model/measurement-type'
import type { VisualBand, VisualHit, VisualSearchOptions, VisualTemplate } from './model'
import { saveVisualSearchMutation, withVisualSearchId } from './saved-commands'

export const NOW = '2026-10-22T09:00:00.000Z'

export function sequence(prefix = 'id'): () => string {
  let n = 0
  return () => `${prefix}-${++n}`
}

export function twoSheets(): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'Electrical.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [0, 1].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
      label: `E-10${sourceIndex + 1}`,
    })),
    documentId: 'doc-1',
  })
  doc.pages.forEach((page, i) => (page.id = `page-${i + 1}`))
  const duplex = {
    ...defaultMeasurementType('measure-count'),
    id: 'duplex',
    name: 'Duplex receptacle',
  }
  doc.records.measurementTypes.push(duplex)
  return doc
}

export const TEMPLATE: VisualTemplate = {
  kind: 'vector',
  source: {
    documentId: 'doc-1',
    pageIndex: 0,
    boxMm: { minX: 95, minY: 95, maxX: 105, maxY: 105 },
  },
  segments: [-2, 0, 2, 0, 0, -2, 0, 2],
  arcRadii: [2.5],
  filled: false,
  radiusMm: 2.5,
  hash: 'abc',
  mirrorHash: 'abd',
  tag: null,
}

export const OPTIONS: VisualSearchOptions = {
  anySize: false,
  sameRotation: false,
  scope: { kind: 'document' },
  countedViewKinds: ['plan', 'rcp'],
}

export function hit(
  pageIndex: number,
  x: number,
  y: number,
  band: VisualBand = 'exact',
  extra: Partial<VisualHit> = {},
): VisualHit {
  return {
    id: `doc-1:${pageIndex}:${Math.round(x)}:${Math.round(y)}`,
    documentId: 'doc-1',
    pageIndex,
    pose: { x, y, rotation: 0, mirrored: false, scale: 1 },
    score: band === 'exact' ? 1 : band === 'strong' ? 0.93 : 0.8,
    band,
    source: 'coverage',
    outlineMm: [],
    ...extra,
  }
}

/**
 * Count as on the document as `SSR-1` writes it: one count per page of the kept hits as the
 * Duplex condition, then the search saved with what it counted and the rejected hits, in one step.
 */
export function countAs(
  doc: PdfDocument,
  kept: readonly VisualHit[],
  rejected: readonly VisualHit[] = [],
): { history: PdfHistory; searchId: string } {
  const history = new PdfHistory(doc)
  const ids = sequence('m')
  const markups = doc.pages.flatMap((page, pageIndex) => {
    const points = kept.filter((item) => item.pageIndex === pageIndex)
    if (!points.length) return []
    const markup = createMeasurementMarkup(
      doc,
      {
        kind: 'measure-count',
        pageId: page.id,
        typeId: 'duplex',
        geometry: { points: points.map((item) => ({ x: item.pose.x, y: item.pose.y })) },
        author: 'Tester',
        at: NOW,
      },
      ids,
    )
    return [withVisualSearchId(markup, 'search-1')]
  })
  let searchId = ''
  const result = runPdfCommand(history, (candidate, base) => {
    addMarkupsMutation(markups, { now: NOW })(candidate, base)
    saveVisualSearchMutation(
      {
        id: 'search-1',
        name: 'Duplex receptacle',
        template: TEMPLATE,
        options: OPTIONS,
        marks: 'with-marks',
        conditionId: 'duplex',
        rejected,
        searchedPages: doc.pages.map((page) => ({ documentId: doc.documentId, pageId: page.id })),
        markupIds: markups.map((markup) => markup.id),
      },
      { now: NOW, onSaved: (id) => (searchId = id) },
    )(candidate, base)
  })
  if (result.status !== 'committed') throw new Error(`Count as: ${result.status}`)
  return { history, searchId }
}
