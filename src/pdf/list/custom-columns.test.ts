import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { customColumnKey, type PdfCustomColumn } from '../model/markups-list'
import {
  addCustomColumnMutation,
  customColumnValues,
  deleteCustomColumnMutation,
  editCustomColumnMutation,
  editMarkupsListCustomCellMutation,
  FORMULA_CELL_MESSAGE,
  moveCustomColumnMutation,
  nextMarkupsListSort,
  setMarkupsListColumnVisibleMutation,
  setMarkupsListSortMutation,
} from './commands'
import { markupsListCsv } from './csv'
import {
  customFormulaError,
  evaluateCustomFormula,
  NO_CHOICE,
  parseCustomFormula,
  renameInFormula,
} from './custom-columns'
import { markupsListRowCells, markupsListTable } from './table'
import { fileSheetQuery } from '../store/file-query'

/** Paper mm of one real foot at 1/4″ = 1′-0″ (ratio 48). */
const FT = 304.8 / 48

const TYPE: PdfCustomColumn = { id: 'col-type', name: 'Type', kind: 'text' }
const QTY: PdfCustomColumn = { id: 'col-qty', name: 'Qty', kind: 'number' }
const GRADE: PdfCustomColumn = {
  id: 'col-grade',
  name: 'Grade',
  kind: 'choice',
  choices: ['A', 'B'],
}
const DOUBLE: PdfCustomColumn = {
  id: 'col-double',
  name: 'Double',
  kind: 'formula',
  expression: '[Length] * 2',
  decimals: 1,
}

function fixture(): PdfDocument {
  const doc = createPdfDocument(
    {
      assetId: 'c'.repeat(64),
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
    },
    () => 'page-1',
  )
  doc.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal-1',
    ),
  ]
  doc.records.markupsList.customColumns = [TYPE, QTY, GRADE, DOUBLE].map((c) => structuredClone(c))
  doc.records.markupsList.columns = [
    { id: 'subject', widthPx: null },
    ...doc.records.markupsList.customColumns.map((c) => ({
      id: customColumnKey(c.id),
      widthPx: null,
    })),
  ]
  doc.records.markupsList.groupBy = 'none'
  const length = (id: string, feet: number, at: string) => {
    const markup = createMeasurementMarkup(
      doc,
      {
        kind: 'measure-length',
        pageId: 'page-1',
        geometry: { a: { x: 10, y: 10 }, b: { x: 10 + feet * FT, y: 10 }, offsetMm: 5 },
        author: 'Ann',
        at,
      },
      () => id,
    ) as PdfMarkup
    doc.records.markups.push(markup)
    return markup
  }
  length('l1', 24, '2026-10-12T08:00:00.000Z').customValues = {
    'col-type': 'Wall',
    'col-qty': 2,
    'col-grade': 'B',
  }
  length('l2', 10, '2026-10-12T09:00:00.000Z').customValues = { 'col-qty': 1.5, 'col-grade': 'A' }
  return doc
}

const texts = (doc: PdfDocument) => {
  const table = markupsListTable(fileSheetQuery(doc), doc)
  return table.rows.map((row) =>
    markupsListRowCells(table, row)
      .map((cell) => cell.text)
      .join(' | '),
  )
}

describe('custom column formulas', () => {
  it('parses Bluebeam expressions with precedence, unary minus and bracketed names', () => {
    const parsed = parseCustomFormula('[Length] * 2 + -( [wall  area] - 1,5) / 3')
    expect(parsed.ok && parsed.names).toEqual(['Length', 'wall  area'])
    const column: PdfCustomColumn = { id: 'f', name: 'F', kind: 'formula', expression: '1 + 2 * 3' }
    expect(
      evaluateCustomFormula(column, [column], { quantities: {}, format: null, values: {} }),
    ).toBe(7)
    for (const bad of ['', '[Length', '2 +', '(1 + 2', '1 + 2)', '1 2', 'Length * 2', '[ ]'])
      expect(parseCustomFormula(bad).ok, bad).toBe(false)
  })

  it('refuses unknown names, text columns and cycles; quantities win over columns', () => {
    const a: PdfCustomColumn = { id: 'a', name: 'A', kind: 'formula', expression: '[B] + 1' }
    const b: PdfCustomColumn = { id: 'b', name: 'B', kind: 'formula', expression: '[A] * 2' }
    expect(customFormulaError(a, [a, b])).toMatch(/reaches itself/)
    expect(customFormulaError({ id: 'x', expression: '[Nope]' }, [TYPE])).toMatch(/Nope/)
    expect(customFormulaError({ id: 'x', expression: '[type] * 2' }, [TYPE])).toMatch(/text column/)
    expect(customFormulaError({ id: 'x', expression: '[Qty] * [AREA]' }, [QTY])).toBeNull()
  })

  it('renames a column inside formulas, whatever case and spaces it was written in', () => {
    expect(renameInFormula('[ qty ] * [Length] + [QTY]', 'Qty', 'Pieces')).toBe(
      '[Pieces] * [Length] + [Pieces]',
    )
    expect(renameInFormula('[Length]', 'Qty', 'Pieces')).toBeNull()
  })
})

describe('Markups List custom columns', () => {
  it('shows values and formulas in the markup’s units, sums numbers and searches custom text', () => {
    const doc = fixture()
    expect(texts(doc)).toEqual([
      'Length | Wall | 2 | B | 48.0',
      'Length |  | 1.5 | A | 20.0',
      'Total (2 markups) |  | 3.5 |  | 68.0',
    ])
    const table = markupsListTable(fileSheetQuery(doc), doc)
    expect(table.gridColumns.map((c) => [c.id, c.editable ? c.field.type : null])).toEqual([
      ['subject', 'text'],
      ['custom:col-type', 'text'],
      ['custom:col-qty', 'number'],
      ['custom:col-grade', 'choice'],
      ['custom:col-double', null],
    ])
    // Typed values: a number, a choice; none where blank.
    expect(table.rows[1].values['custom:col-type']).toBeUndefined()
    expect(table.rows[1].values['custom:col-qty']).toBe(1.5)
    expect(table.rows[1].values['custom:col-grade']).toBe('A')
    doc.records.markupsList.filter.text = 'wall'
    expect(markupsListTable(fileSheetQuery(doc), doc).itemIds).toEqual(['l1'])
  })

  it('shows a formula’s fault on its cells and leaves them blank', () => {
    const doc = fixture()
    doc.records.markupsList.customColumns[3].expression = '[Type] * 2'
    const table = markupsListTable(fileSheetQuery(doc), doc)
    expect(markupsListRowCells(table, table.rows[0])[4]).toMatchObject({
      text: '',
      title: expect.stringMatching(/text column/),
    })
  })

  it('sorts by a custom column, blanks last', () => {
    const doc = fixture()
    const history = new PdfHistory(doc)
    runPdfCommand(
      history,
      setMarkupsListSortMutation(nextMarkupsListSort(null, customColumnKey('col-qty'))),
    )
    expect(markupsListTable(fileSheetQuery(history.document), history.document).itemIds).toEqual([
      'l2',
      'l1',
    ])
    runPdfCommand(
      history,
      setMarkupsListSortMutation({
        columnId: customColumnKey('col-type'),
        direction: 'descending',
      }),
    )
    expect(markupsListTable(fileSheetQuery(history.document), history.document).itemIds).toEqual([
      'l1',
      'l2',
    ])
    runPdfCommand(
      history,
      setMarkupsListSortMutation({
        columnId: customColumnKey('col-double'),
        direction: 'descending',
      }),
    )
    expect(markupsListTable(fileSheetQuery(history.document), history.document).itemIds).toEqual([
      'l1',
      'l2',
    ])
  })

  it('writes custom columns to the CSV as shown, numbers without the formula guard', () => {
    const doc = fixture()
    doc.records.markups[1].customValues = { 'col-qty': -1, 'col-type': '=cmd' }
    const csv = markupsListCsv(markupsListTable(fileSheetQuery(doc), doc)).split('\r\n')
    expect(csv[0]).toBe('Subject,Type,Qty,Grade,Double')
    expect(csv[1]).toBe('Length,Wall,2,B,48.0')
    expect(csv[2]).toBe("Length,'=cmd,-1,,20.0")
  })
})

describe('Markups List custom column commands', () => {
  const now = '2026-10-12T12:00:00.000Z'

  it("starts a choice column from the listed markups' values, in first-use order", () => {
    const doc = fixture()
    doc.records.markups[1].customValues = { 'col-grade': ' A ', 'col-type': '' }
    expect(customColumnValues(fileSheetQuery(doc), 'col-grade')).toEqual(['B', 'A'])
    expect(customColumnValues(fileSheetQuery(doc), 'col-type')).toEqual(['Wall'])
    expect(customColumnValues(fileSheetQuery(doc), 'col-none')).toEqual([])
  })

  it('edits cells: text, numbers (comma decimals), choices; refuses formulas, bad values and locks', () => {
    const history = new PdfHistory(fixture())
    const run = (mutation: Parameters<typeof runPdfCommand>[1]) => runPdfCommand(history, mutation)
    expect(
      run(editMarkupsListCustomCellMutation(['l1', 'l2'], 'col-qty', '3,25', { now })).status,
    ).toBe('committed')
    expect(history.document.records.markups.map((m) => m.customValues?.['col-qty'])).toEqual([
      3.25, 3.25,
    ])
    expect(history.document.records.markups[0].modifiedAt).toBe(now)
    run(editMarkupsListCustomCellMutation(['l2'], 'col-type', ' Slab '))
    expect(history.document.records.markups[1].customValues?.['col-type']).toBe('Slab')
    run(editMarkupsListCustomCellMutation(['l2'], 'col-grade', NO_CHOICE))
    expect(history.document.records.markups[1].customValues).not.toHaveProperty('col-grade')
    run(editMarkupsListCustomCellMutation(['l1'], 'col-type', ''))
    expect(history.document.records.markups[0].customValues).not.toHaveProperty('col-type')
    const formula = run(editMarkupsListCustomCellMutation(['l1'], 'col-double', '3'))
    expect(formula.status === 'rejected' && formula.errors[0]).toBe(FORMULA_CELL_MESSAGE)
    expect(run(editMarkupsListCustomCellMutation(['l1'], 'col-qty', 'many')).status).toBe(
      'rejected',
    )
    expect(run(editMarkupsListCustomCellMutation(['l1'], 'col-grade', 'C')).status).toBe('rejected')
    history.undo()
    expect(history.document.records.markups[0].customValues?.['col-type']).toBe('Wall')
    const locked = fixture()
    locked.records.markups[0].locked = true
    expect(
      runPdfCommand(
        new PdfHistory(locked),
        editMarkupsListCustomCellMutation(['l1'], 'col-qty', '1'),
      ).status,
    ).toBe('rejected')
  })

  it('adds a column shown at the end, refuses repeated names and broken formulas', () => {
    const history = new PdfHistory(fixture())
    const run = (mutation: Parameters<typeof runPdfCommand>[1]) => runPdfCommand(history, mutation)
    expect(
      run(
        addCustomColumnMutation(
          { name: ' Area x ', kind: 'formula', expression: '[Area] * [Qty]' },
          { newId: () => 'col-new' },
        ),
      ).status,
    ).toBe('committed')
    const setup = history.document.records.markupsList
    expect(setup.customColumns.at(-1)).toEqual({
      id: 'col-new',
      name: 'Area x',
      kind: 'formula',
      expression: '[Area] * [Qty]',
    })
    expect(setup.columns.at(-1)?.id).toBe('custom:col-new')
    expect(run(addCustomColumnMutation({ name: 'type', kind: 'text' })).status).toBe('rejected')
    expect(
      run(addCustomColumnMutation({ name: 'X', kind: 'formula', expression: '[Grade]' })).status,
    ).toBe('rejected')
    expect(
      run(addCustomColumnMutation({ name: 'X', kind: 'choice', choices: [' ', ''] })).status,
    ).toBe('rejected')
    run(setMarkupsListColumnVisibleMutation(customColumnKey('col-new'), false))
    run(setMarkupsListColumnVisibleMutation(customColumnKey('col-new'), true))
    expect(history.document.records.markupsList.columns.at(-1)?.id).toBe('custom:col-new')
    expect(run(setMarkupsListColumnVisibleMutation('custom:gone', true)).status).toBe('rejected')
  })

  it('renames into formulas and converts values when the kind or choices change', () => {
    const history = new PdfHistory(fixture())
    const run = (mutation: Parameters<typeof runPdfCommand>[1]) => runPdfCommand(history, mutation)
    run(editCustomColumnMutation('col-double', { expression: '[Qty] * 2' }))
    run(editCustomColumnMutation('col-qty', { name: 'Pieces' }))
    const columns = () => history.document.records.markupsList.customColumns
    expect(columns()[3].expression).toBe('[Pieces] * 2')
    run(editCustomColumnMutation('col-qty', { kind: 'text' }))
    expect(history.document.records.markups[0].customValues?.['col-qty']).toBe('2')
    run(editCustomColumnMutation('col-type', { kind: 'number' }))
    expect(history.document.records.markups[0].customValues).not.toHaveProperty('col-type')
    run(editCustomColumnMutation('col-grade', { choices: ['A', 'C'] }))
    expect(history.document.records.markups[0].customValues).not.toHaveProperty('col-grade')
    expect(history.document.records.markups[1].customValues?.['col-grade']).toBe('A')
    run(editCustomColumnMutation('col-double', { decimals: undefined }))
    expect(columns()[3]).not.toHaveProperty('decimals')
    expect(run(editCustomColumnMutation('col-double', { decimals: 9 })).status).toBe('rejected')
    expect(run(editCustomColumnMutation('col-grade', { name: 'pieces' })).status).toBe('rejected')
  })

  it('deletes a column with its place, sort and values; orders columns; keeps one shown column', () => {
    const history = new PdfHistory(fixture())
    const run = (mutation: Parameters<typeof runPdfCommand>[1]) => runPdfCommand(history, mutation)
    run(
      setMarkupsListSortMutation({ columnId: customColumnKey('col-qty'), direction: 'ascending' }),
    )
    run(deleteCustomColumnMutation('col-qty'))
    const doc = history.document
    expect(doc.records.markupsList.customColumns.map((c) => c.id)).toEqual([
      'col-type',
      'col-grade',
      'col-double',
    ])
    expect(doc.records.markupsList.columns.map((c) => c.id)).not.toContain('custom:col-qty')
    expect(doc.records.markupsList.sort).toBeNull()
    expect(
      doc.records.markups.every((m) => !m.customValues || !('col-qty' in m.customValues)),
    ).toBe(true)
    run(moveCustomColumnMutation('col-double', 0))
    expect(history.document.records.markupsList.customColumns[0].id).toBe('col-double')
    const single = fixture()
    single.records.markupsList.columns = [{ id: customColumnKey('col-type'), widthPx: null }]
    expect(
      runPdfCommand(new PdfHistory(single), deleteCustomColumnMutation('col-type')).status,
    ).toBe('rejected')
  })
})
