/**
 * Fixtures of the sheet store's tests: a two-page takeoff (as the Summary's tests build it) with a
 * zone set, a second layer and status in use, and a fake reader that has page text.
 */
import type { PdfPageText, PdfReader } from '../../integrations/pdf'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'

export const FOOT = 304.8

const square = (x: number, size: number) => [
  { x, y: 0 },
  { x: x + size, y: 0 },
  { x: x + size, y: size },
  { x, y: size },
]

/**
 * Pages `page-1` and `page-2` (labels "1", "2"), both at 1:1 imperial. A folder "Concrete" with
 * "Slab": a 1 ft and a 2 ft square on page 1 (the 2 ft one on layer `hidden-layer`, status
 * `accepted`, a default status), a 1 ft square on page 2 (hand value "East" of set `phases`); a Default count with
 * two points on page 2. Set "Phases" has a zone "Phase 1" (x 0 to 1 ft) on each page, the one on
 * page 2 locked.
 */
export function storeFixture(): { document: PdfDocument; slab: string; folder: string } {
  let n = 0
  const id = () => `sf-${++n}`
  const history = markupHistory()
  let folder = ''
  let slab = ''
  runPdfCommand(
    history,
    addTakeoffFolderMutation('Concrete', null, { onAdded: (v) => (folder = v) }),
  )
  runPdfCommand(
    history,
    addConditionMutation(
      {
        kind: 'measure-area',
        name: 'Slab',
        folderId: folder,
        values: { quantities: { depthMm: FOOT } },
      },
      { onAdded: (v) => (slab = v) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  document.layers.push({ id: 'hidden-layer', name: 'Hidden', visible: false })
  document.records.fields = [
    ...document.records.fields,
    {
      id: 'phases',
      name: 'Phases',
      kind: 'choice',
      order: 0,
      choices: [
        { id: 'phases-1', name: 'Phase 1' },
        { id: 'phases-east', name: 'East' },
      ],
      splitRows: true,
    },
  ]
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
  const add = (markup: PdfMarkup) => {
    document.records.markups.push(markup)
    return markup
  }
  for (const pageId of ['page-1', 'page-2'])
    add({
      ...testZone({
        id: `zone-${pageId}`,
        setId: 'phases',
        pageId,
        name: 'Phase 1',
        outline: [
          { x: 0, y: 0 },
          { x: FOOT, y: 0 },
          { x: FOOT, y: 3 * FOOT },
          { x: 0, y: 3 * FOOT },
        ],
      }),
      locked: pageId === 'page-2',
    } as PdfMarkup)
  const area = (pageId: string, x: number, size: number) =>
    add(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-area',
          pageId,
          typeId: slab,
          geometry: { loops: [square(x, size)] },
          author: 'Ann',
          at: T0,
        },
        id,
      ) as PdfMarkup,
    )
  area('page-1', 0, FOOT)
  const big = area('page-1', 0, 2 * FOOT)
  big.layerId = 'hidden-layer'
  big.statusId = 'accepted'
  const east = area('page-2', 2 * FOOT, FOOT) as PdfMarkup & {
    fields?: Record<string, string>
  }
  east.fields = { phases: 'East' }
  east.author = 'Bob'
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-2',
        geometry: {
          points: [
            { x: 1, y: 1 },
            { x: 2, y: 2 },
          ],
        },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMarkup,
  )
  return { document, slab, folder }
}

/** One line of text on a source page, 2 mm per character. */
export const pageText = (pageIndex: number, text: string): PdfPageText => ({
  pageIndex,
  runs: [
    {
      text,
      startMm: { x: 0, y: 100 },
      endMm: { x: text.length * 2, y: 100 },
      upMm: { x: 0, y: 3 },
      boxMm: { minX: 0, minY: 99, maxX: text.length * 2, maxY: 103 },
      endsLine: true,
    },
  ],
})

/** A reader that only reads page text (`texts` by source page). */
export const textReader = (texts: readonly string[]): PdfReader =>
  ({
    pageCount: texts.length,
    pageText: async (index: number) => pageText(index, texts[index] ?? ''),
  }) as unknown as PdfReader
