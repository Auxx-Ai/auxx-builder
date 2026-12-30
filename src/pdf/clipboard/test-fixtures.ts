/**
 * A small project for the paste-to-levels rows: S-104 at LEVEL 4 (1/8"), S-105 at LEVEL 5 (1/4")
 * and the partial S-105A at LEVEL 5, every view on one grid; a calibrated Area on S-104. Tests
 * only.
 */
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setScaleMutation } from '../commands/calibrations'
import type { DocumentIndex, IndexedSheet, IndexedView } from '../drawing-index/index-view'
import { readLevelNavigation } from '../drawing-index/level-navigation'
import { createMeasurementMarkup, createPdfDocument, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const NUMBERS: [string, number][] = [
  ['1', 0],
  ['2', 6000],
  ['3', 12000],
]
const LETTERS: [string, number][] = [
  ['A', 0],
  ['B', 7000],
]
const SCALES: Record<number, string> = { 48: '1/4" = 1\'-0"', 96: '1/8" = 1\'-0"' }

function plan(
  id: string,
  title: string,
  ratio: number,
  at: { x: number; y: number },
  extent = { x: 12000, y: 7000 },
): IndexedView {
  const page = (x: number, y: number) => ({ x: at.x + x / ratio, y: at.y + y / ratio })
  const crossings = NUMBERS.flatMap(([n, x]) =>
    LETTERS.map(([l, y]) => ({ grids: [n, l] as [string, string], point: page(x, y) })),
  )
  const far = page(extent.x, extent.y)
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title,
    kind: 'plan',
    planType: 'framing',
    level: /LEVEL (\d+)/.exec(title)?.[0] ?? null,
    scale: SCALES[ratio],
    boxMm: box(at.x - 10, at.y - 10, far.x + 10, far.y + 10),
    confidence: 'high',
    coverage: null,
    grids: {
      names: [...NUMBERS.map(([n]) => n), ...LETTERS.map(([l]) => l)],
      families: [
        { angleDeg: 90, names: NUMBERS.map(([n]) => n) },
        { angleDeg: 0, names: LETTERS.map(([l]) => l) },
      ],
      crossings,
      range: null,
    },
  } as IndexedView
}

const sheet = (pageId: string, number: string, views: IndexedView[]): IndexedSheet => ({
  entryId: `sheet:${pageId}`,
  pageId,
  pageNumber: 1,
  sourceIndex: 0,
  sheetNumber: number,
  title: '',
  discipline: 'structural',
  scale: null,
  confidence: 'high',
  titleBlockMm: null,
  views,
})

const indexes = (): DocumentIndex[] => [
  {
    documentId: 'pdf-s',
    name: 'pdf-s',
    pageCount: 3,
    indexedPages: 3,
    state: 'current',
    sheets: [
      sheet('s4', 'S-104', [plan('v4', 'LEVEL 4 FRAMING PLAN', 96, { x: 100, y: 100 })]),
      sheet('s5', 'S-105', [plan('v5', 'LEVEL 5 FRAMING PLAN', 48, { x: 50, y: 50 })]),
      sheet('s5a', 'S-105A', [
        plan('v5a', 'LEVEL 5 FRAMING PLAN AREA A', 48, { x: 50, y: 50 }, { x: 6000, y: 7000 }),
      ]),
    ],
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
  },
]

/** S-104's page mm of a grid point. */
const onS104 = (x: number, y: number) => ({ x: 100 + x / 96, y: 100 + y / 96 })

/** The PDF of three sheets with its level navigation and a core Area on S-104. */
export function pasteLevelsProject() {
  const document = createPdfDocument({
    assetId: 'd'.repeat(64),
    fileName: 'S.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
    documentId: 'pdf-s',
  })
  document.pages.forEach((page, i) => {
    page.id = ['s4', 's5', 's5a'][i]
    page.label = ['S-104', 'S-105', 'S-105A'][i]
  })
  const areaType = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
  const corners = [onS104(0, 0), onS104(3000, 0), onS104(3000, 3000), onS104(0, 3000)]
  const area = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 's4',
      typeId: areaType.id,
      author: 'Ann',
      at: '2026-10-23T10:00:00.000Z',
      geometry: { loops: [corners] },
    },
    () => 'core',
  ) as PdfMarkup
  document.records.markups.push(area)
  const history = new PdfHistory(document)
  runPdfCommand(
    history,
    setScaleMutation({ kind: 'page' }, ['s4'], {
      ratio: 96,
      source: { kind: 'preset', presetId: 'custom' },
      format: defaultMeasureFormat('imperial'),
    }),
  )
  return { history, nav: readLevelNavigation(indexes()), area }
}
