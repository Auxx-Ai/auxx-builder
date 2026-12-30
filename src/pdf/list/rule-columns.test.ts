import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfField } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { customColumnKey, type PdfCustomColumn } from '../model/markups-list'
import { defaultTakeoffSummarySetup, type PdfTakeoffBreakdown } from '../model/takeoff'
import { summaryCellTexts, summaryTable } from '../takeoff/summary'
import {
  addCustomColumnMutation,
  editCustomColumnMutation,
  setMarkupsListGroupingMutation,
} from './commands'
import { columnFieldIds, customFormulaError, formulaFieldsOf } from './custom-columns'
import { markupsListEntriesInDocument } from './entries-scan'
import { betweenFormula, parseBetween, ruleBetweenNames } from './rule-bands'
import { markupsListRowCells, markupsListTable } from './table'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8
let n = 0
const id = () => `r-${++n}`

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** The plan's Shoring band, with a rate per band. */
const SHORING: PdfCustomColumn = {
  id: 'shoring',
  name: 'Shoring band',
  kind: 'rule',
  bands: [
    { when: "[Clear height] <= 10'", label: 'A · up to 10′', value: 2 },
    { when: "[Clear height] > 10' and [Clear height] <= 14'", label: 'B · 10′ to 14′', value: 3 },
    { when: "[Clear height] > 14' and [Clear height] <= 20'", label: 'C · 14′ to 20′', value: 5 },
  ],
  otherwise: { label: 'D · over 20′', value: 8 },
}

/** The Clear height field: a length zones set. */
const CLEAR_HEIGHT: PdfField = { id: 'height', name: 'Clear height', kind: 'length', order: 0 }

/**
 * A deck 4 ft × 1 ft (at 1:1, imperial) across zones that set Clear height, each 1 ft wide: 9′,
 * 12′ and 16′, the last foot outside every zone (no height).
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
  document.records.fields = [structuredClone(CLEAR_HEIGHT)]
  // A zone's values are its fields (F12).
  const zone = (name: string, x: number, feet: number): PdfZoneMarkup =>
    testZone({
      id: `zone-${name}`,
      setId: 'height',
      name,
      outline: rect(x, 0, FOOT, FOOT),
      zoneFields: { height: feet * FOOT },
    })
  document.records.markups.unshift(zone('Z1', 0, 9), zone('Z2', FOOT, 12), zone('Z3', 2 * FOOT, 16))
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId: deck,
      geometry: { loops: [rect(0, 0, 4 * FOOT, FOOT)] },
      author: 'Ann',
      at: T0,
    },
    () => 'deck-1',
  ) as PdfMarkup
  document.records.markups.push(markup)
  document.records.markupsList.customColumns.push(structuredClone(SHORING))
  return { document, deck }
}

/** Each part's band, in band order (the part with no height last, blank). */
const partBands = (document: PdfDocument) =>
  (markupsListEntriesInDocument(document)[0].parts ?? [])
    .map((part) => part.custom.shoring?.text ?? '')
    .sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))

describe('rule columns (ZR-3)', () => {
  it('gives each field part the label of the first band that holds', () => {
    const { document } = sample()
    expect(customFormulaError(SHORING, [SHORING], formulaFieldsOf(document.records))).toBeNull()
    expect(partBands(document)).toEqual([
      'A · up to 10′',
      'B · 10′ to 14′',
      'C · 14′ to 20′',
      // A part with no height is no band, not "otherwise".
      '',
    ])
    // The row lists its parts' bands.
    expect(markupsListEntriesInDocument(document)[0].custom.shoring?.text).toBe(
      'A · up to 10′, B · 10′ to 14′, C · 14′ to 20′',
    )
  })

  it('uses otherwise when no band holds, and none when there is no otherwise', () => {
    const { document } = sample()
    const zone = document.records.markups.find((m) => m.id === 'zone-Z3')
    if (zone?.kind !== 'zone') throw new Error('zone')
    zone.zoneFields = { height: 25 * FOOT }
    expect(partBands(document)).toContain('D · over 20′')
    delete document.records.markupsList.customColumns[0].otherwise
    expect(partBands(document).filter((band) => band === '')).toHaveLength(2)
  })

  it('lets formulas read a band’s value as [Column.value], per part', () => {
    const { document } = sample()
    const cost: PdfCustomColumn = {
      id: 'cost',
      name: 'Shoring cost',
      kind: 'formula',
      expression: '[Shoring band.value] * [Area]',
    }
    document.records.markupsList.customColumns.push(cost)
    const columns = document.records.markupsList.customColumns
    const fields = formulaFieldsOf(document.records)
    expect(customFormulaError(cost, columns, fields)).toBeNull()
    const [entry] = markupsListEntriesInDocument(document)
    expect(entry.parts?.map((part) => part.custom.cost?.text ?? '').sort()).toEqual([
      '',
      '2',
      '3',
      '5',
    ])
    expect(entry.custom.cost?.text).toBe('10')
    expect(columnFieldIds(cost, columns, fields)).toEqual(['height'])
  })

  it('refuses a rule named without .value, unknown names and cycles through rules', () => {
    const { document } = sample()
    const sets = formulaFieldsOf(document.records)
    const columns = document.records.markupsList.customColumns
    expect(
      customFormulaError({ id: 'x', expression: '[Shoring band] * 2' }, columns, sets),
    ).toMatch(/\[Shoring band\.value\]/)
    const broken: PdfCustomColumn = {
      ...SHORING,
      bands: [{ when: '[Nope] > 1', label: 'A' }],
    }
    expect(customFormulaError(broken, [broken], sets)).toMatch(/^Band 1: .*Nope/)
    const loop: PdfCustomColumn[] = [
      { id: 'f', name: 'F', kind: 'formula', expression: '[R.value] + 1' },
      { id: 'r', name: 'R', kind: 'rule', bands: [{ when: '[F] > 1', label: 'Big' }] },
    ]
    expect(customFormulaError(loop[1], loop, sets)).toMatch(/reaches itself/)
    expect(customFormulaError(loop[0], loop, sets)).toMatch(/reaches itself/)
  })

  it('checks band formulas in the column commands and renames [Column.value]', () => {
    const { document } = sample()
    document.records.markupsList.customColumns.push({
      id: 'cost',
      name: 'Shoring cost',
      kind: 'formula',
      expression: '[Shoring band.value] * [Area]',
    })
    const history = new PdfHistory(document)
    expect(
      runPdfCommand(
        history,
        editCustomColumnMutation('shoring', { bands: [{ when: '[Nope] > 1', label: 'A' }] }),
      ).status,
    ).toBe('rejected')
    expect(
      runPdfCommand(
        history,
        addCustomColumnMutation({
          name: 'Tall',
          kind: 'rule',
          bands: [{ when: "[Clear height] > 12'", label: 'Tall' }],
        }),
      ).status,
    ).toBe('committed')
    expect(
      runPdfCommand(history, editCustomColumnMutation('shoring', { name: 'Shoring' })).status,
    ).toBe('committed')
    const cost = history.document.records.markupsList.customColumns.find((c) => c.id === 'cost')
    expect(cost?.expression).toBe('[Shoring.value] * [Area]')
  })

  it('breaks the Summary down by the rule column, lines adding up to the deck', () => {
    const { document, deck } = sample()
    const rowsOf = (breakdown: PdfTakeoffBreakdown[], expanded: string[]) => {
      const table = summaryTable(
        fileSheetQuery(document),
        document,
        { ...defaultTakeoffSummarySetup(), breakdown },
        { expanded: new Set(expanded) },
      )
      const quantity = table.columns.findIndex((column) => column.id === 'quantity1')
      return table.rows.map((row) => {
        const cells = summaryCellTexts(table, row)
        return [cells[0].trim(), cells[quantity]]
      })
    }
    const condition = `condition:${deck}`
    expect(rowsOf([{ kind: 'column', columnId: 'shoring' }], [condition])).toEqual(
      expect.arrayContaining([
        ['Deck', '4.00 ft²'],
        ['A · up to 10′', '1.00 ft²'],
        ['B · 10′ to 14′', '1.00 ft²'],
        ['C · 14′ to 20′', '1.00 ft²'],
        ['—', '1.00 ft²'],
      ]),
    )
    const labels = rowsOf([{ kind: 'column', columnId: 'shoring' }], [condition]).map((r) => r[0])
    expect(labels.indexOf('A · up to 10′')).toBeLessThan(labels.indexOf('B · 10′ to 14′'))
    expect(labels.indexOf('C · 14′ to 20′')).toBeLessThan(labels.indexOf('—'))
  })

  it('groups the Markups List by the rule column, a split markup in each of its bands', () => {
    const { document } = sample()
    const history = new PdfHistory(document)
    expect(
      runPdfCommand(history, setMarkupsListGroupingMutation(customColumnKey('shoring'))).status,
    ).toBe('committed')
    expect(
      runPdfCommand(history, setMarkupsListGroupingMutation(customColumnKey('gone'))).status,
    ).toBe('rejected')
    const grouped = history.document
    grouped.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'area', widthPx: null },
      { id: customColumnKey('shoring'), widthPx: null },
    ]
    const table = markupsListTable(fileSheetQuery(grouped), grouped)
    const kind: Record<string, string> = {
      line: 'item',
      'group-header': 'group',
      'group-footer': 'subtotal',
      'grand-total': 'total',
    }
    const texts = table.rows.map(
      (row) =>
        `${kind[row.kind]}: ${markupsListRowCells(table, row)
          .map((c) => c.text)
          .join(' | ')}`,
    )
    expect(texts).toEqual([
      'group: A · up to 10′ (1) |  | ',
      'item: Area | 1.00 ft² | A · up to 10′',
      'subtotal: Subtotal | 1.00 ft² | ',
      'group: B · 10′ to 14′ (1) |  | ',
      'item: Area | 1.00 ft² | B · 10′ to 14′',
      'subtotal: Subtotal | 1.00 ft² | ',
      'group: C · 14′ to 20′ (1) |  | ',
      'item: Area | 1.00 ft² | C · 14′ to 20′',
      'subtotal: Subtotal | 1.00 ft² | ',
      'group: — (1) |  | ',
      'item: Area | 1.00 ft² | ',
      'subtotal: Subtotal | 1.00 ft² | ',
      'total: Total (1 markup) | 4.00 ft² | ',
    ])
    expect(new Set(table.rows.map((row) => row.id)).size).toBe(table.rows.length)
    expect(table.itemIds).toEqual(['deck-1'])
    // "N without a band" in the column's header menu.
    expect(table.withoutBand.shoring).toEqual(['deck-1'])
  })
})

describe('the between shortcut (ZR-3)', () => {
  it('writes and reads a between with its ends', () => {
    const between = { name: 'Clear height', from: "10'", to: "14'", ends: '(]' as const }
    const when = betweenFormula(between)
    expect(when).toBe("[Clear height] > 10' and [Clear height] <= 14'")
    expect(parseBetween(when ?? '')).toEqual(between)
    expect(betweenFormula({ ...between, from: '', ends: '[)' })).toBe("[Clear height] < 14'")
    expect(parseBetween("[Clear height] < 14'")).toEqual({
      name: 'Clear height',
      from: '',
      to: "14'",
      ends: '()',
    })
    expect(betweenFormula({ ...between, from: '3 m', to: '', ends: '[]' })).toBe(
      '[Clear height] >= 3m',
    )
    expect(betweenFormula({ ...between, from: '', to: '' })).toBeNull()
    expect(parseBetween('[A] > 1 and [B] < 2')).toBeNull()
    expect(parseBetween('[Area] * 2 > 1')).toBeNull()
  })

  it('offers number and length fields, columns, band values and quantities', () => {
    const { document } = sample()
    const columns: PdfCustomColumn[] = [
      ...document.records.markupsList.customColumns,
      { id: 'rate', name: 'Rate', kind: 'number' },
      { id: 'tall', name: 'Tall', kind: 'rule', bands: [{ when: '[Rate] > 1', label: 'T' }] },
    ]
    const names = ruleBetweenNames(columns[2], columns, formulaFieldsOf(document.records))
    // Repeat (F18) is a number field too.
    expect(names.slice(0, 4)).toEqual(['Clear height', 'Repeat', 'Shoring band.value', 'Rate'])
    expect(names).toContain('Area')
  })
})
