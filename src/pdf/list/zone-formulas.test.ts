import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfField } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { customColumnKey, type PdfCustomColumn } from '../model/markups-list'
import { addCustomColumnMutation } from './commands'
import { customFormulaError, formulaFieldsOf, isBluebeamFormula } from './custom-columns'
import { markupsListEntriesInDocument } from './entries-scan'
import { markupsListRowCells, markupsListTable } from './table'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8
let n = 0
const id = () => `z-${++n}`

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/**
 * A deck 3 ft × 1 ft (at 1:1, imperial) where zones set the Clear height field: Low (9′) at x 0 to
 * 1 ft, High (12′) at x 1 to 2 ft, the last foot outside every zone (the field's default 10′, F5
 * level 7).
 */
function sample() {
  const history = markupHistory()
  let deck = ''
  const added = runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: 'Deck', folderId: null },
      { onAdded: (v) => (deck = v) },
    ),
  )
  if (added.status !== 'committed') throw new Error(JSON.stringify(added))
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  const fields: PdfField[] = [
    {
      id: 'height',
      name: 'Clear height',
      kind: 'length',
      order: 0,
      default: { kind: 'constant', value: 10 * FOOT },
    },
    {
      id: 'note',
      name: 'Note',
      kind: 'choice',
      order: 1,
      choices: [
        { id: 'n1', name: 'Ramp' },
        { id: 'n2', name: 'Flat' },
      ],
    },
    {
      id: 'use',
      name: 'Use',
      kind: 'choice',
      order: 2,
      choices: [
        { id: 'u1', name: 'Ramp' },
        { id: 'u2', name: 'Deck' },
      ],
    },
  ]
  document.records.fields = fields
  // A zone's values are its fields (F12).
  const zone = (name: string, x: number, feet: number): PdfZoneMarkup =>
    testZone({
      id: `zone-${name}`,
      setId: 'height',
      name,
      outline: rect(x, 0, FOOT, FOOT),
      zoneFields: { height: feet * FOOT },
    })
  document.records.markups.unshift(zone('Low', 0, 9), zone('High', FOOT, 12))
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId: deck,
      geometry: { loops: [rect(0, 0, 3 * FOOT, FOOT)] },
      author: 'Ann',
      at: T0,
    },
    () => 'deck-1',
  ) as PdfMarkup
  document.records.markups.push(markup)
  return { document, deck, markup }
}

const column = (column: PdfCustomColumn) => column
const HEIGHT_AREA = column({
  id: 'ha',
  name: 'Height area',
  kind: 'formula',
  expression: '[Clear height] * [Area]',
  decimals: 2,
})

/** Each part's cell of `columnId`, sorted (the split's order is the resolver's). */
const partCells = (document: PdfDocument, columnId: string) =>
  (markupsListEntriesInDocument(document)[0].parts ?? [])
    .map((part) => part.custom[columnId]?.text ?? '')
    .sort()

const zoneOf = (document: PdfDocument, name: string) =>
  document.records.markups.find((m) => m.id === `zone-${name}`) as PdfZoneMarkup

describe('fields in formulas, per part (ZR-2, takeoff-fields.md F6)', () => {
  it('evaluates [Clear height] * [Area] per part: the zone’s value, the default outside', () => {
    const { document } = sample()
    document.records.markupsList.customColumns.push(HEIGHT_AREA)
    expect(
      customFormulaError(HEIGHT_AREA, [HEIGHT_AREA], formulaFieldsOf(document.records)),
    ).toBeNull()
    expect(partCells(document, 'ha')).toEqual(['10.00', '12.00', '9.00'])
    // The whole row crosses zones: its value is the parts' sum.
    expect(markupsListEntriesInDocument(document)[0].custom.ha?.text).toBe('31.00')
  })

  it('takes a value by hand over every zone (F5: hand before zone)', () => {
    const { document, markup } = sample()
    if (markup.kind !== 'measure-area') throw new Error('area')
    markup.fields = { height: 11 * FOOT }
    document.records.markupsList.customColumns.push(HEIGHT_AREA)
    const [entry] = markupsListEntriesInDocument(document)
    expect(entry.custom.ha?.text).toBe('33.00')
  })

  it('reads a whole markup in one zone from that zone, and compares with length literals', () => {
    const { document, markup } = sample()
    if (markup.kind !== 'measure-area') throw new Error('area')
    markup.geometry.loops = [rect(FOOT * 0.25, 0, FOOT * 0.5, FOOT)]
    document.records.markupsList.customColumns.push(
      HEIGHT_AREA,
      column({ id: 'tall', name: 'Tall', kind: 'formula', expression: "[Clear height] > 10'" }),
      column({
        id: 'band',
        name: 'Band',
        kind: 'formula',
        expression: "if([Clear height] <= 10', 1, 2)",
      }),
    )
    const [entry] = markupsListEntriesInDocument(document)
    expect(entry.parts).toBeUndefined()
    expect(entry.custom.ha?.text).toBe('4.50')
    expect(entry.custom.tall?.text).toBe('no')
    expect(entry.custom.tall?.number).toBeUndefined()
    expect(entry.custom.band?.text).toBe('1')
  })

  it('compares a choice field with text in quotes, per part', () => {
    const { document } = sample()
    const fields = formulaFieldsOf(document.records)
    zoneOf(document, 'Low').zoneFields = { height: 9 * FOOT, note: 'Ramp', use: 'Ramp' }
    zoneOf(document, 'High').zoneFields = { height: 12 * FOOT, note: 'Flat', use: 'Deck' }
    const ramp = column({
      id: 'ramp',
      name: 'Ramp area',
      kind: 'formula',
      expression: 'if([Note] = "ramp" and [Use] != "Deck", [Area], 0)',
      decimals: 2,
    })
    const band = column({
      id: 'kind',
      name: 'Kind',
      kind: 'rule',
      bands: [{ when: '[Use] = "Deck"', label: 'Deck' }],
      otherwise: { label: 'Other' },
    })
    document.records.markupsList.customColumns.push(ramp, band)
    expect(customFormulaError(ramp, [ramp, band], fields)).toBeNull()
    expect(customFormulaError(band, [ramp, band], fields)).toBeNull()
    // Outside every zone the Note has no value: blank, as a number field without one.
    expect(partCells(document, 'ramp')).toEqual(['', '0.00', '1.00'])
    expect(partCells(document, 'kind')).toEqual(['', 'Deck', 'Other'])
    const error = (expression: string) => customFormulaError({ id: 'x', expression }, [], fields)
    expect(error('[Note] > "a"')).toMatch(/compare it with text in quotes/)
    expect(error('[Note] = 2')).toMatch(/compares text only with text/)
    expect(error('[Clear height] = "tall"')).toMatch(/compares text only with text/)
    expect(error('"a" * 2')).toMatch(/Text in quotes/)
    expect(error('[Note]')).toMatch(/choice field/)
  })

  it('scales a number column by the part’s share unless it is the same in every zone', () => {
    const { document } = sample()
    document.records.markupsList.customColumns.push(
      HEIGHT_AREA,
      column({ id: 'total', name: 'Total', kind: 'number' }),
      column({ id: 'rate', name: 'Rate', kind: 'number', split: 'whole' }),
      column({ id: 'cost', name: 'Cost', kind: 'formula', expression: '[Rate] * [Area]' }),
      column({ id: 'half', name: 'Half', kind: 'formula', expression: '[Total] / 2' }),
    )
    document.records.markups.at(-1)!.customValues = { total: 30, rate: 5 }
    const [entry] = markupsListEntriesInDocument(document)
    expect(entry.parts?.map((part) => part.custom.total?.text)).toEqual(['10', '10', '10'])
    expect(entry.parts?.map((part) => part.custom.rate?.text)).toEqual(['5', '5', '5'])
    expect(entry.parts?.map((part) => part.custom.cost?.text)).toEqual(['5', '5', '5'])
    expect(entry.parts?.map((part) => part.custom.half?.text)).toEqual(['5', '5', '5'])
    // The row keeps the markup's own values.
    expect([entry.custom.total?.text, entry.custom.cost?.text]).toEqual(['30', '15'])
  })

  it('refuses unknown names and choice fields read as numbers, in the commands too', () => {
    const { document } = sample()
    const fields = formulaFieldsOf(document.records)
    expect(customFormulaError({ id: 'x', expression: '[Note] * 2' }, [], fields)).toMatch(
      /choice field/,
    )
    expect(customFormulaError({ id: 'x', expression: '[Nope]' }, [], fields)).toMatch(/Nope/)
    // Repeat (F18) is a field formulas can read.
    expect(customFormulaError({ id: 'x', expression: '[Repeat] * [Area]' }, [], fields)).toBeNull()
    // The column dialog's command checks the names against the document's fields.
    const history = new PdfHistory(document)
    const add = (expression: string) =>
      runPdfCommand(history, addCustomColumnMutation({ name: 'New', kind: 'formula', expression }))
    expect(add('[Nope] * 2').status).toBe('rejected')
    expect(add('[Clear height] * 2').status).toBe('committed')
  })

  it('expands a split row into its parts with their values', () => {
    const { document } = sample()
    document.records.markupsList.customColumns.push(HEIGHT_AREA)
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'area', widthPx: null },
      { id: customColumnKey('ha'), widthPx: null },
    ]
    document.records.markupsList.groupBy = 'none'
    const closed = markupsListTable(fileSheetQuery(document), document)
    expect(closed.rows[0].expanded).toBe(false)
    const open = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['deck-1'],
    })
    expect(
      open.rows
        .slice(1, 4)
        .map((row) =>
          markupsListRowCells(open, row)
            .slice(1)
            .map((cell) => cell.text)
            .join(' | '),
        )
        .sort(),
    ).toEqual(['1.00 ft² | 10.00', '1.00 ft² | 12.00', '1.00 ft² | 9.00'])
    expect(open.rows[1]).toMatchObject({ kind: 'child', rowId: 'deck-1', parentId: 'deck-1' })
    expect(open.hasCounts).toBe(false)
  })
})

describe('Bluebeam export of formulas (Q6)', () => {
  const columns: PdfCustomColumn[] = [
    { id: 'q', name: 'Qty', kind: 'number' },
    { id: 'a', name: 'A', kind: 'formula', expression: '[Length] * 2 + [Qty]' },
    { id: 'b', name: 'B', kind: 'formula', expression: '[A] / 3' },
    { id: 'c', name: 'C', kind: 'formula', expression: "if([Length] > 10', 1, 2)" },
    { id: 'd', name: 'D', kind: 'formula', expression: '[C] + 1' },
    { id: 'e', name: 'E', kind: 'formula', expression: '[Clear height] * [Area]' },
    { id: 'f', name: 'F', kind: 'formula', expression: 'max([Length], 2)' },
  ]
  it('keeps plain arithmetic a formula; conditions, functions and fields export values', () => {
    expect(columns.map((c) => isBluebeamFormula(c, columns))).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
  })

  it('does not count a power as Bluebeam plain arithmetic (RFD13: Bluebeam support unconfirmed)', () => {
    const power: PdfCustomColumn = {
      id: 'p',
      name: 'P',
      kind: 'formula',
      expression: '[Length] ^ 2',
    }
    expect(isBluebeamFormula(power, [power])).toBe(false)
  })
})
