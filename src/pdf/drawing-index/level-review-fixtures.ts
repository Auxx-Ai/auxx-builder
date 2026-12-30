/**
 * Fixtures of the level review's tests: a project whose register sheets are sheet files with stored
 * index entries, as intake and the background queue leave them; nothing opened, no tab.
 */
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { sheetFileDocument } from '../intake/sheet-file'
import { INDEX_PASSES, type IndexPass, PASS_VERSIONS, sheetContext, viewsBasis } from './passes'

export interface ReviewSheetSpec {
  number: string
  /** The plan views' titles. */
  views: readonly string[]
  /** Every index pass stored, not only `sheet` and `views`. Default true. */
  complete?: boolean
  /** Gridlines read on each view: numbers and letters (`gridOf`). */
  grid?: { numbers: number; letters: number }
  /** The sheet numbers the page's callout lines name (as real pages write them); default none. */
  callouts?: readonly string[]
}

/** The hash of a fixture's sheet file. */
export const reviewSha = (at: number) => at.toString(16).padStart(64, '0')

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
  minX,
  minY,
  maxX,
  maxY,
})

const line = (name: string, sx: number, sy: number, ex: number, ey: number) => ({
  name,
  start: { x: sx, y: sy },
  end: { x: ex, y: ey },
  bubbles: 'end',
  bubbleCentres: [{ x: ex, y: ey }],
  bubbleRadiusMm: 4,
  text: name,
  lineFound: true,
  confidence: 'high',
})

/** A view's grids reading: `numbers` vertical lines and `letters` horizontal ones, 20 mm apart. */
function gridReading(grid: { numbers: number; letters: number }) {
  const numbers = Array.from({ length: grid.numbers }, (_, i) => String(i + 1))
  const letters = Array.from({ length: grid.letters }, (_, i) => String.fromCharCode(65 + i))
  return {
    grids: {
      grids: [
        ...numbers.map((name, i) => line(name, 120 + i * 20, 110, 120 + i * 20, 390)),
        ...letters.map((name, i) => line(name, 110, 120 + i * 20, 490, 120 + i * 20)),
      ],
      families: [
        { angleRad: Math.PI / 2, names: numbers },
        { angleRad: 0, names: letters },
      ],
    },
    scale: null,
    tooDense: false,
  }
}

/** A page's raw callout candidates naming `sheets`: "SEE <sheet>", the shape the callouts pass stores. */
const calloutLines = (sourceIndex: number, sheets: readonly string[]) => ({
  sourceIndex,
  lines: sheets.map((sheet, i) => ({
    line: `SEE ${sheet}`,
    boxMm: box(200, 200 + i * 5, 240, 203 + i * 5),
    words: [sheet],
    reference: { detail: null, sheet, start: 4, end: 4 + sheet.length },
    spans: [],
    runs: [],
  })),
})

/** Stores one sheet file's entries; `at` makes its hash. */
export async function storeReviewSheet(
  store: DrawingIndexStore,
  at: number,
  spec: ReviewSheetSpec,
): Promise<void> {
  const sha256 = reviewSha(at)
  const document = sheetFileDocument({
    sha256,
    fileName: `${spec.number}.pdf`,
    byteLength: 1,
    pages: [{ widthMm: 914, heightMm: 610, rotation: 0, label: spec.number }],
  })
  const sheet = {
    sheetNumber: { text: spec.number, boxMm: box(860, 95, 890, 110) },
    title: null,
    scale: null,
    confidence: 'high',
    titleBlockMm: box(780, 15, 900, 300),
  } as Parameters<typeof viewsBasis>[0]
  const key = (pass: IndexPass) => ({
    assetId: sha256,
    sourceIndex: 0,
    pass,
    passVersion: PASS_VERSIONS[pass],
  })
  const viewBox = box(100, 100, 500, 400)
  const values: Partial<Record<IndexPass, unknown>> = {
    sheet: { context: sheetContext(sha256, document.pages), sheet, layout: null },
    views: {
      basis: viewsBasis(sheet),
      views: spec.views.map((title, i) => ({
        id: `v${i + 1}`,
        number: String(i + 1),
        title,
        titleBoxMm: null,
        scale: {
          text: '1/8" = 1\'-0"',
          ratio: 96,
          source: 'title',
          boxMm: null,
        },
        boxMm: { ...viewBox, minX: viewBox.minX + i * 2 },
        rotation: 0,
        source: 'title',
        confidence: 'high',
      })),
    },
  }
  if (spec.complete !== false) {
    const variants = Object.fromEntries(
      spec.grid
        ? spec.views.map((_, i) => [
            JSON.stringify([{ ...viewBox, minX: viewBox.minX + i * 2 }, null]),
            gridReading(spec.grid!),
          ])
        : [],
    )
    values.grids = { variants }
    values.levels = { variants: {} }
    values.tables = { basis: '', tables: [], ids: [] }
    values.tags = { pattern: '', tags: [] }
    values.callouts = spec.callouts ? calloutLines(0, spec.callouts) : { candidates: [] }
  }
  for (const pass of INDEX_PASSES)
    if (values[pass] !== undefined) await store.put(key(pass), values[pass])
}

/** The project of `specs`, one register sheet each, `at` from `first` (nothing stored). */
export function reviewProject(
  specs: readonly Pick<ReviewSheetSpec, 'number'>[],
  documentId = 'project-1',
  first = 1,
): ProjectDocument {
  return {
    ...createProjectDocument({ name: 'Review', documentId }),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: [] }],
    sheets: specs.map((spec, i) => {
      const sha256 = reviewSha(first + i)
      return {
        id: `sheet-${spec.number}`,
        number: spec.number,
        revisions: [
          {
            documentId: sheetFileDocumentId(sha256),
            pageId: sheetFilePageId(sha256, 0),
            sha256,
            issueId: 'issue-1',
          },
        ],
      }
    }),
  }
}
