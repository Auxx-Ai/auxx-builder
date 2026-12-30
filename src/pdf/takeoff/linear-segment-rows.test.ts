/**
 * A Linear's value sets as takeoff rows (package 6): rows and the values each reads, workbook
 * writes, cutting and moving a row: the real commands and the real quantity source. Made-up
 * numbers.
 *
 * What Review said of a condition-bound bid's passes when a fold, a Join's move-down or a cut
 * changed a row id went with condition binding; a row's own values are asserted on the port's
 * parts, which is what a bid read.
 */
import { describe, expect, it } from 'vitest'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import {
  cutOriginOf,
  cutRowZones,
  ITEM_ZONE_SET_ID,
  itemZoneId,
} from '../../project-records/takeoff-rows'
import type { HistoryMutation } from '../../shell/history/document-history'
import { takeoffRowId } from '../../takeoff/contract/row'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { CUT_MESSAGES, cutMarkupAtZonesMutation } from '../commands/cut-markup'
import { setFieldValueMutation } from '../commands/fields'
import { runPdfCommand } from '../commands/history'
import {
  addConditionMutation,
  addTakeoffFolderMutation,
  moveRowsMutation,
} from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { countItemPieces } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { pdfDocumentErrors } from '../model/validation'
import { fieldValue } from './field-values'
import { takeoffObjectQuantities } from './quantities'
import { cellMutation } from './workbook-writes'

const LATER = '2026-11-05T12:00:00.000Z'
const HEIGHT = FIXED_INPUT_IDS.heightMm
const WASTE = FIXED_INPUT_IDS.wastePercent
let n = 0
const opts = { now: T0, newId: () => `id-${++n}` }

/** Four segments along x, 10 mm each. */
const PATH: PdfMeasureVertex[] = [0, 10, 20, 30, 40].map((x) => ({ x, y: 10 }))

function job() {
  const history = markupHistory()
  const run = (mutate: HistoryMutation<PdfDocument>) => {
    const result = runPdfCommand(history, mutate)
    expect(result.status, JSON.stringify(result)).toBe('committed')
  }
  run((candidate) => {
    candidate.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'scale-1',
      ),
    )
  })
  run(addTakeoffFolderMutation('A', null, { ...opts, newId: () => 'a' }))
  run(addTakeoffFolderMutation('B', null, { ...opts, newId: () => 'b' }))
  const add = (name: string, folderId: string) => {
    let id = ''
    run(
      addConditionMutation(
        { kind: 'measure-polylength', name, folderId },
        { ...opts, onAdded: (x) => (id = x) },
      ),
    )
    return id
  }
  const typeId = add('Footing', 'a')
  const other = add('Footing B', 'b')
  const draw = (
    id: string,
    points: PdfMeasureVertex[] = PATH,
    fields?: Record<string, number>,
    onType = typeId,
  ) =>
    run((candidate) => {
      const made = createMeasurementMarkup(
        candidate,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          typeId: onType,
          geometry: { points },
          author: 'Ann',
          at: T0,
        },
        () => id,
      )
      candidate.records.markups.push(fields ? ({ ...made, fields } as typeof made) : made)
    })
  /** A Height on some segments; `id` is the set's id when it is a new one. */
  const hold = (
    markupId: string,
    segmentIndexes: number[],
    mm: number | null,
    id = 'x',
    now = LATER,
  ) =>
    run(
      setFieldValueMutation({ kind: 'segments', markupId, segmentIndexes }, HEIGHT, mm, {
        now,
        newId: () => id,
      }),
    )
  const linear = (id: string) =>
    history.document.records.markups.find((m) => m.id === id) as Extract<
      PdfMeasurementMarkup,
      { kind: 'measure-polylength' }
    >
  return { history, run, draw, hold, linear, typeId, other }
}

const portOf = (document: PdfDocument) => {
  const saved = JSON.parse(JSON.stringify(document))
  return createPdfQuantitySource(
    createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => structuredClone(saved),
        bytes: async () => null,
      },
      openPdfs: () => null,
    }),
  )
}

async function partsOf(document: PdfDocument, markupIds: string[]) {
  const answer = await portOf(document).markupParts!(null, {
    documentId: document.documentId,
    markupIds,
  })
  if ('refusal' in answer) throw new Error(answer.refusal)
  return answer.parts
}

const lengthOf = (document: PdfDocument, markup: PdfMarkup) =>
  countItemPieces(markup).reduce(
    (sum, piece) =>
      sum + (takeoffObjectQuantities(document, piece as PdfMeasurementMarkup)?.values[1] ?? 0),
    0,
  )
const totalLength = (document: PdfDocument) =>
  document.records.markups
    .filter((markup) => markup.kind === 'measure-polylength')
    .reduce((sum, markup) => sum + lengthOf(document, markup), 0)

describe('a Linear’s rows', () => {
  it('a value set is a row of its own, and they add up to the Linear', async () => {
    const { history, draw, hold, linear } = job()
    draw('l')
    hold('l', [1, 3], 1000)
    const parts = await partsOf(history.document, ['l'])
    expect(parts.map((part) => part.zones.map((zone) => zone.zoneId))).toEqual([[], ['item:x']])
    expect(parts.map((part) => part.label)).toEqual([
      expect.stringContaining('Segments 1, 3'),
      expect.stringContaining('Segments 2, 4'),
    ])
    const lengths = parts.map((part) => part.quantities[0].value ?? 0)
    expect(lengths[0] + lengths[1]).toBeCloseTo(lengthOf(history.document, linear('l')), 6)
    expect(lengths[0]).toBeCloseTo(lengths[1], 6)
    const held = parts[1].fields?.find((cell) => cell.fieldId === HEIGHT)
    expect(held).toMatchObject({ value: 1000, origin: 'item' })
    expect(parts[1].itemsChangedAt).toBe(LATER)
  })

  it('a Linear with none keeps its row and its silence', async () => {
    const { history, draw } = job()
    draw('l')
    const [part] = await partsOf(history.document, ['l'])
    expect(part.zones).toEqual([])
    expect(part.itemsChangedAt).toBeUndefined()
    expect(part.linearChangedAt).toBeDefined()
    expect(part.label).not.toContain('Segment')
  })
})

describe('a Linear’s rows by zone', () => {
  it('each value set per zone is its own row, no row twice, and they add up', async () => {
    const { history, draw, hold, run, linear } = job()
    run((candidate) => {
      candidate.records.fields?.push({
        id: 'pour',
        name: 'Pour',
        kind: 'choice',
        order: 50,
        splitRows: true,
        choices: [
          { id: 'c-1', name: 'P1' },
          { id: 'c-2', name: 'P2' },
        ],
      })
      candidate.records.markups.push(
        testZone({
          id: 'z1',
          setId: 'pour',
          name: 'P1',
          outline: [
            { x: -5, y: 0 },
            { x: 15, y: 0 },
            { x: 15, y: 40 },
            { x: -5, y: 40 },
          ],
        }),
      )
    })
    draw('l')
    hold('l', [1], 1000)
    const answer = await portOf(history.document).markupParts!(null, {
      documentId: history.document.documentId,
      markupIds: ['l'],
      zoneSetIds: ['pour'],
    })
    if ('refusal' in answer) throw new Error(answer.refusal)
    const ids = answer.parts.map((part) =>
      takeoffRowId({
        kind: 'measured',
        scope: { id: history.document.documentId },
        markupId: part.markupId,
        zones: part.zones.map(({ setId, zoneId }) => ({ setId, zoneId })),
      }),
    )
    // The set's segment crosses the zone's edge at x 15, as does nothing else of the own row but
    // the first segment, wholly inside.
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(4 - 1 + 1)
    const sum = answer.parts.reduce((total, part) => total + (part.quantities[0].value ?? 0), 0)
    expect(sum).toBeCloseTo(lengthOf(history.document, linear('l')), 6)
  })

  it('each row reads its own values: Height 1000 mm on the set, the Linear’s on the rest', async () => {
    const { history, draw, hold } = job()
    draw('l', PATH, { [HEIGHT]: 500 })
    hold('l', [1], 1000)
    const parts = await partsOf(history.document, ['l'])
    const height = (mark: string) =>
      parts
        .find((part) => (part.zones[0]?.zoneId ?? '') === mark)!
        .fields?.find((cell) => cell.fieldId === HEIGHT)?.value
    expect(height('item:x')).toBe(1000)
    expect(height('')).toBe(500)
  })
})

describe('the row a Linear’s piece is', () => {
  const mark = { setId: ITEM_ZONE_SET_ID, zoneId: itemZoneId('x') }
  const piece = 'l~cut~count-item=item:x~n-1'
  it('a piece that folded is the row its id names; a count’s is not, with no mark', () => {
    expect(cutRowZones(piece, [], { linear: true })).toEqual([mark])
    expect(cutRowZones(piece, [])).toBeNull()
    expect(cutRowZones(piece, [mark], { linear: true })).toEqual([mark])
    expect(cutRowZones('l~cut~count-item=item:~n-1', [], { linear: true })).toEqual([])
    expect(cutRowZones('l~cut~~n-1', [], { linear: true })).toBeNull()
    expect(cutRowZones('l', [], { linear: true })).toBeNull()
  })
})

describe('cutting and moving a row of segments', () => {
  it('a set’s row becomes Linears of their own, one per run, that take the set as their own values', () => {
    const { history, draw, hold, run, other, linear } = job()
    draw('l')
    hold('l', [0, 2], 1000)
    const before = totalLength(history.document)
    let ids: { markupIds: string[] } | null = null
    run(
      moveRowsMutation(
        [{ markupId: 'l', cutAt: [{ setId: ITEM_ZONE_SET_ID, zoneId: itemZoneId('x') }] }],
        { conditionId: other },
        { ...opts, onMovedRows: (done) => (ids = done) },
      ),
    )
    const pieces = ids!.markupIds.map(linear)
    expect(pieces).toHaveLength(2)
    for (const piece of pieces) {
      expect(cutOriginOf(piece.id)).toBe('l')
      expect(piece.typeId).toBe(other)
      expect(piece.fields?.[HEIGHT]).toBe(1000)
      expect(piece.geometry.points.some((point) => point.segment)).toBe(false)
      expect(fieldValue(history.document, piece, HEIGHT).origin).toBe('hand')
    }
    const kept = linear('l')
    expect(kept.geometry.points.some((point) => point.segment)).toBe(false)
    expect(totalLength(history.document)).toBeCloseTo(before, 6)
    expect(pdfDocumentErrors(history.document)).toEqual([])
    expect(history.undo()).toBeTruthy()
    expect(linear('l').geometry.points.filter((point) => point.segment)).toHaveLength(2)
  })

  it('the own row goes and leaves the sets’ rows behind', () => {
    const { history, draw, hold, run, other, linear } = job()
    draw('l')
    hold('l', [1], 1000)
    const before = totalLength(history.document)
    let ids: { markupIds: string[] } | null = null
    run(
      moveRowsMutation(
        [{ markupId: 'l', cutAt: [] }],
        { conditionId: other },
        { ...opts, onMovedRows: (done) => (ids = done) },
      ),
    )
    // Segments 1 and 3 and 4: two runs, each the other condition's.
    expect(ids!.markupIds).toHaveLength(2)
    expect(ids!.markupIds.every((id) => linear(id).typeId === other)).toBe(true)
    expect(linear('l').typeId).not.toBe(other)
    expect(linear('l').fields?.[HEIGHT]).toBe(1000)
    expect(totalLength(history.document)).toBeCloseTo(before, 6)
  })

  it('a cut refused by the sum changes nothing: the band’s corner', () => {
    const { history, draw, hold, run, linear } = job()
    run((candidate) => {
      const type = candidate.records.measurementTypes.find((t) => t.name === 'Footing')!
      type.drawAs = 'band'
      type.thicknessMm = 4
    })
    // Off the path, so the band's center line is longer or shorter round its corner.
    draw('l', [
      { x: 0, y: 0, justification: 'left' },
      { x: 20, y: 0, justification: 'left' },
      { x: 20, y: 20 },
    ])
    hold('l', [1], 1000)
    const result = runPdfCommand(
      history,
      cutMarkupAtZonesMutation('l', [{ setId: ITEM_ZONE_SET_ID, zoneId: itemZoneId('x') }], opts),
    )
    expect(result).toMatchObject({ status: 'rejected', errors: [CUT_MESSAGES.sum] })
    expect(linear('l').geometry.points).toHaveLength(3)
  })
})

describe('workbook writes to a row of segments', () => {
  const rowOf = (markupId: string, group?: string) => ({
    id: 'row' as never,
    source: {
      kind: 'measured' as const,
      scope: { id: 'doc' },
      markupId,
      zones: group ? [{ setId: ITEM_ZONE_SET_ID, zoneId: itemZoneId(group) }] : [],
    },
  })
  const write = (row: ReturnType<typeof rowOf>, fieldId: string, value: number | null) =>
    cellMutation({ row, field: { kind: 'field', fieldId }, value } as never)

  it('a value goes to that set; a size cell too; the own row stays the Linear’s', () => {
    const { draw, hold, run, linear } = job()
    draw('l')
    hold('l', [1], 1000)
    run(write(rowOf('l', 'x'), HEIGHT, 1500) as HistoryMutation<PdfDocument>)
    expect(linear('l').geometry.points[1].segment?.fields?.[HEIGHT]).toBe(1500)
    expect(linear('l').fields?.[HEIGHT]).toBeUndefined()
    run(
      cellMutation({
        row: rowOf('l', 'x'),
        field: { kind: 'size', size: 'height' },
        value: 1600,
      } as never) as HistoryMutation<PdfDocument>,
    )
    expect(linear('l').geometry.points[1].segment?.fields?.[HEIGHT]).toBe(1600)
    run(write(rowOf('l'), HEIGHT, 700) as HistoryMutation<PdfDocument>)
    expect(linear('l').fields?.[HEIGHT]).toBe(700)
    expect(linear('l').geometry.points[1].segment?.fields?.[HEIGHT]).toBe(1600)
  })

  it('a value equal to the Linear’s own folds the row, and a stale write is refused', () => {
    const { history, draw, hold, run, linear } = job()
    draw('l', PATH, { [HEIGHT]: 700 })
    hold('l', [1], 1000)
    const write700 = write(rowOf('l', 'x'), HEIGHT, 700) as HistoryMutation<PdfDocument>
    run(write700)
    expect(linear('l').geometry.points.some((point) => point.segment)).toBe(false)
    const result = runPdfCommand(history, write700)
    expect(result.status).toBe('rejected')
  })

  it('what a segment cannot hold is refused with its reason', () => {
    const { history, draw, hold, run } = job()
    draw('l')
    hold('l', [1], 1000)
    run((candidate) => {
      candidate.records.fields?.push({ id: WASTE, name: 'Waste', kind: 'number', order: 99 })
    })
    const result = runPdfCommand(
      history,
      write(rowOf('l', 'x'), WASTE, 5) as HistoryMutation<PdfDocument>,
    )
    expect(JSON.stringify(result)).toMatch(/Waste|whole/i)
  })
})
