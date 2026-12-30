import { describe, expect, it } from 'vitest'
import {
  buildClearPlan,
  buildCopy,
  buildFillPlan,
  buildPastePlan,
  buildRowsClearPlan,
  buildRowsCopy,
  fillShortcutBounds,
  joinUnitCells,
  type GridData,
  parseClipboardRows,
  parseTsv,
  pastedRowIds,
  selectRows,
  serializeTsv,
  skippedMessage,
  stashCopy,
} from './clipboard'
import { parseHtmlTable } from './clipboard-html'
import {
  amountField,
  booleanField,
  choiceField,
  type GridColumn,
  type GridFormulaEditor,
  moneyField,
  reasonLabel,
  textField,
} from './fields'
import { buildGridIndex, endpointAt, singleRange } from './range'
import type { CellRange, GridRow } from './types'

describe('TSV', () => {
  it('quotes cells with tabs, line breaks or a leading quote as Excel does, and reads them back', () => {
    const rows = [
      ['plain', 'with\ttab', 'two\nlines'],
      ['"quoted"', 'inner " quote', ''],
    ]
    const tsv = serializeTsv(rows)
    expect(tsv).toBe('plain\t"with\ttab"\t"two\nlines"\n"""quoted"""\tinner " quote\t\n')
    expect(parseTsv(tsv)).toEqual(rows)
  })

  it('reads Excel and Sheets output: CRLF, no final line break, empty cells and rows', () => {
    expect(parseTsv('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
    expect(parseTsv('a\tb')).toEqual([['a', 'b']])
    expect(parseTsv('a\t\tb\n\nc')).toEqual([['a', '', 'b'], [''], ['c']])
    expect(parseTsv('a\t')).toEqual([['a', '']])
    expect(parseTsv('')).toEqual([])
    expect(parseTsv('"x\r\ny"\tz')).toEqual([['x\r\ny', 'z']])
  })

  it('reads a quote that does not close a cell as plain text', () => {
    expect(parseTsv('"12" pipe\tx')).toEqual([['"12" pipe', 'x']])
    expect(parseTsv('5" pipe\t"open')).toEqual([['5" pipe', '"open']])
  })

  it('takes this tab’s own copy losslessly, other text as TSV', () => {
    stashCopy('1\n', [[{ display: '1', raw: 1.0001, fieldType: 'money' }]])
    expect(parseClipboardRows('1\n')).toEqual([[{ display: '1', raw: 1.0001, fieldType: 'money' }]])
    expect(parseClipboardRows('2\n')).toEqual([[{ display: '2' }]])
  })
})

const columns: GridColumn[] = [
  { id: 'name', header: 'Name', width: 100, field: textField(), editable: true },
  { id: 'qty', header: 'Qty', width: 100, field: amountField(['SF', 'CY']), editable: true },
  { id: 'cost', header: 'Cost', width: 100, field: moneyField(), editable: true },
  { id: 'total', header: 'Total', width: 100, field: moneyField(), editable: false },
]
const line = (id: string, name: string, cost: number): GridRow => ({
  id,
  kind: 'line',
  depth: 0,
  values: { name, qty: { amount: 1, unit: 'SF' }, cost, total: cost },
})
function gridData(rows: GridRow[]): GridData {
  return {
    rows,
    columns,
    index: buildGridIndex(
      rows.map((r) => r.id),
      columns.map((c) => c.id),
    ),
    isEditable: (row) => row.kind === 'line',
  }
}
const rows: GridRow[] = [
  { id: 'g', kind: 'group-header', depth: 0, label: 'Group', values: {} },
  line('a', 'Alpha', 10),
  line('b', 'Beta', 20),
  { id: 'p', kind: 'placeholder', depth: 0, values: {} },
]
const data = gridData(rows)
const at = (r: number, c: number) =>
  endpointAt(data.index, r, c) as NonNullable<ReturnType<typeof endpointAt>>
const range = (r0: number, c0: number, r1: number, c1: number): CellRange => ({
  anchor: at(r0, c0),
  focus: at(r1, c1),
})

describe('grid copy', () => {
  it('writes numbers as numbers, an amount as number and unit, and keeps the values', () => {
    const { tsv, html, rows: payloads } = buildCopy(range(1, 0, 2, 2), data)
    expect(tsv).toBe('Alpha\t1\tSF\t10\nBeta\t1\tSF\t20\n')
    expect(payloads[0][2]).toEqual({ display: '$10.00', raw: 10, fieldType: 'money' })
    expect(html).toContain(
      '<tr><td class=t>Alpha</td><td class=n x:num="1">1</td><td class=t>SF</td><td class=m x:num="10">10</td></tr>',
    )
    expect(parseHtmlTable(html)).toEqual([
      ['Alpha', '1', 'SF', '10'],
      ['Beta', '1', 'SF', '20'],
    ])
  })

  it('writes a group label in the first column and escapes HTML', () => {
    const odd = gridData([
      { id: 'g', kind: 'group-header', depth: 0, label: 'A & <B>', values: {} },
      line('a', '=1+1', 1),
    ])
    const { tsv, html } = buildCopy(
      { anchor: endpointAt(odd.index, 0, 0) as never, focus: endpointAt(odd.index, 1, 1) as never },
      odd,
    )
    expect(tsv).toBe('A & <B>\t\t\n=1+1\t1\tSF\n')
    expect(html).toContain('<td class=t>A &amp; &lt;B&gt;</td>')
  })
})

describe('clipboard HTML', () => {
  it('reads tables from spreadsheets: entities, line breaks, colspans, th', () => {
    const html =
      '<html><body><table><tr><th>A</th><td colspan="2">B&nbsp;&amp;&#67;</td></tr>\n<tr><td>x<br>y</td><td><span>1,200</span></td></tr></table></body></html>'
    expect(parseHtmlTable(html)).toEqual([
      ['A', 'B &C', ''],
      ['x\ny', '1,200'],
    ])
  })

  it('reads text without a table as one cell per line', () => {
    expect(parseHtmlTable('<p>one</p><p>two</p>')).toEqual([['one'], ['two']])
  })

  it('pastes HTML when there is no text (Safari)', () => {
    expect(parseClipboardRows('', '<table><tr><td>a</td></tr></table>')).toEqual([
      [{ display: 'a' }],
    ])
  })
})

describe('paste of amounts in two columns', () => {
  it('joins a number and a known unit into an amount cell', () => {
    const plan = buildPastePlan(parseClipboardRows('X\t2\tCY\t5\n'), singleRange(at(1, 0)), data)
    expect(plan.edit.updates).toEqual([
      { rowId: 'a', columnId: 'name', value: 'X' },
      { rowId: 'a', columnId: 'qty', value: { amount: 2, unit: 'CY' } },
      { rowId: 'a', columnId: 'cost', value: 5 },
    ])
  })

  it('leaves a number followed by other text alone', () => {
    expect(
      joinUnitCells([{ display: '2' }, { display: 'apples' }], columns, 1).map((c) => c.display),
    ).toEqual(['2', 'apples'])
  })
})

describe('selection after a paste', () => {
  it('follows the pasted rows by id, the run around the first when they are apart', () => {
    const plan = buildPastePlan(parseClipboardRows('X\nY\nZ\n'), singleRange(at(2, 0)), data)
    expect(plan.edit.newRows).toHaveLength(2)
    expect(pastedRowIds(plan, data, ['n1', 'n2'])).toEqual(['b', 'n1', 'n2'])
    // Shown afterwards with the new lines in another group: b, then n2 elsewhere.
    const after = gridData([
      line('n1', 'X', 0),
      { id: 'g', kind: 'group-header', depth: 0, label: 'Group', values: {} },
      line('a', 'Alpha', 10),
      line('b', 'Y', 20),
      line('n2', 'Z', 0),
    ])
    const selected = selectRows(['b', 'n2', 'n1'], 0, 0, after.index)
    expect(selected?.range.anchor.rowId).toBe('b')
    expect(selected?.range.focus.rowId).toBe('n2')
    expect(selected?.elsewhere).toBe(1)
    expect(selectRows(['missing'], 0, 0, after.index)).toBeNull()
  })
})

describe('grid paste', () => {
  it('lands a block at the range’s top left, skipping cells that cannot take it, by reason', () => {
    const plan = buildPastePlan(
      parseClipboardRows('X\t2 CY\tlots\t9\nY\t3\t$4\n'),
      singleRange(at(1, 0)),
      data,
    )
    expect(plan.edit.kind).toBe('paste')
    expect(plan.edit.updates).toEqual([
      { rowId: 'a', columnId: 'name', value: 'X' },
      { rowId: 'a', columnId: 'qty', value: { amount: 2, unit: 'CY' } },
      { rowId: 'b', columnId: 'name', value: 'Y' },
      { rowId: 'b', columnId: 'qty', value: { amount: 3, unit: 'SF' } },
      { rowId: 'b', columnId: 'cost', value: 4 },
    ])
    expect(plan.edit.newRows).toEqual([])
    expect(plan.skipped).toEqual(
      new Map([
        ['not-a-number', 1],
        ['read-only', 1],
      ]),
    )
    expect(skippedMessage(plan.skipped, reasonLabel)).toBe('2 cells skipped (mostly not a number)')
    expect(plan.selection).toEqual({ top: 1, bottom: 2, left: 0, right: 3 })
  })

  it('adds rows for what runs past the last line, in the same edit', () => {
    const plan = buildPastePlan(parseClipboardRows('Q\nR\nS\n'), singleRange(at(2, 0)), data)
    expect(plan.edit.updates).toEqual([{ rowId: 'b', columnId: 'name', value: 'Q' }])
    expect(plan.edit.newRows).toEqual([{ name: 'R' }, { name: 'S' }])
    expect(plan.selection).toEqual({ top: 2, bottom: 4, left: 0, right: 0 })
  })

  it('pastes on the placeholder as new rows only', () => {
    const plan = buildPastePlan(parseClipboardRows('Q\t5\nR\t6\n'), singleRange(at(3, 0)), data)
    expect(plan.edit.updates).toEqual([])
    expect(plan.edit.newRows).toEqual([
      { name: 'Q', qty: { amount: 5, unit: 'SF' } },
      { name: 'R', qty: { amount: 6, unit: 'SF' } },
    ])
  })

  it('fills the whole range from one copied cell, and refuses headers', () => {
    const plan = buildPastePlan(parseClipboardRows('7'), range(0, 2, 2, 2), data)
    expect(plan.edit.updates).toEqual([
      { rowId: 'a', columnId: 'cost', value: 7 },
      { rowId: 'b', columnId: 'cost', value: 7 },
    ])
    expect(plan.skipped.get('read-only')).toBe(1)
  })
})

describe('grid fill and clear', () => {
  it('fills down from the first row of the range, or from the row above a one-row range', () => {
    expect(fillShortcutBounds(range(1, 0, 2, 1), 'down')).toEqual({
      source: { top: 1, bottom: 1, left: 0, right: 1 },
      preview: { top: 1, bottom: 2, left: 0, right: 1 },
    })
    expect(fillShortcutBounds(range(2, 2, 2, 2), 'down')?.source).toEqual({
      top: 1,
      bottom: 1,
      left: 2,
      right: 2,
    })
    expect(fillShortcutBounds(range(0, 0, 0, 0), 'right')).toBeNull()
    const bounds = fillShortcutBounds(range(1, 0, 3, 2), 'down')
    if (!bounds) throw new Error('no bounds')
    const plan = buildFillPlan(bounds.source, bounds.preview, data)
    expect(plan.edit.kind).toBe('fill')
    // The placeholder is not filled.
    expect(plan.edit.updates).toEqual([
      { rowId: 'b', columnId: 'name', value: 'Alpha' },
      { rowId: 'b', columnId: 'qty', value: { amount: 1, unit: 'SF' } },
      { rowId: 'b', columnId: 'cost', value: 10 },
    ])
  })

  it('clears the editable cells that hold a value', () => {
    const plan = buildClearPlan(range(0, 2, 3, 3), data)
    expect(plan.edit.updates).toEqual([
      { rowId: 'a', columnId: 'cost', value: null },
      { rowId: 'b', columnId: 'cost', value: null },
    ])
  })
})

describe('choice and yes/no columns', () => {
  const kinds: GridColumn[] = [
    {
      id: 'role',
      header: 'Role',
      width: 100,
      field: choiceField([
        { value: 'base', label: 'Base' },
        { value: 'exercise', label: 'Exercise' },
      ]),
      editable: true,
    },
    { id: 'include', header: 'Include', width: 60, field: booleanField(), editable: true },
  ]
  const kindRows: GridRow[] = ['a', 'b', 'c'].map((id) => ({
    id,
    kind: 'line',
    depth: 0,
    values: { role: 'base', include: true },
  }))
  const kindData: GridData = {
    rows: kindRows,
    columns: kinds,
    index: buildGridIndex(
      kindRows.map((r) => r.id),
      kinds.map((c) => c.id),
    ),
    isEditable: () => true,
  }
  const cell = (r: number, c: number) =>
    endpointAt(kindData.index, r, c) as NonNullable<ReturnType<typeof endpointAt>>

  it('pastes labels and spreadsheet booleans, skipping what is not a choice', () => {
    const plan = buildPastePlan(
      parseClipboardRows('Exercise\tFALSE\nDeduct\tyes\n'),
      singleRange(cell(0, 0)),
      kindData,
    )
    expect(plan.edit.updates).toEqual([
      { rowId: 'a', columnId: 'role', value: 'exercise' },
      { rowId: 'a', columnId: 'include', value: false },
      { rowId: 'b', columnId: 'include', value: true },
    ])
    expect(skippedMessage(plan.skipped, reasonLabel)).toBe(
      '1 cell skipped (mostly not one of the choices)',
    )
  })

  it('fills a choice and a yes/no value down as they are', () => {
    const rows = kindRows.map((row, i) =>
      i === 0 ? { ...row, values: { role: 'exercise', include: false } } : row,
    )
    const filled = buildFillPlan(
      { top: 0, bottom: 0, left: 0, right: 1 },
      { top: 0, bottom: 2, left: 0, right: 1 },
      { ...kindData, rows },
    )
    expect(filled.edit.updates).toEqual([
      { rowId: 'b', columnId: 'role', value: 'exercise' },
      { rowId: 'b', columnId: 'include', value: false },
      { rowId: 'c', columnId: 'role', value: 'exercise' },
      { rowId: 'c', columnId: 'include', value: false },
    ])
  })
})

describe('copy and cut of selected rows (row selection mode, TE-1)', () => {
  const more = gridData([...rows.slice(0, 3), line('c', 'Gamma', 30), rows[3]])

  it('copies the rows given, in that order, over every column, gaps and all', () => {
    const { tsv, rows: payloads } = buildRowsCopy([1, 3], 0, columns.length - 1, more)
    expect(tsv).toBe('Alpha\t1\tSF\t10\t10\nGamma\t1\tSF\t30\t30\n')
    expect(payloads.map((cells) => cells[0].display)).toEqual(['Alpha', 'Gamma'])
  })

  it('writes the same as a range copy for contiguous rows', () => {
    expect(buildRowsCopy([1, 2], 0, 2, more).tsv).toBe(buildCopy(range(1, 0, 2, 2), more).tsv)
  })

  it('clears the editable cells of the rows given as one edit, over their span', () => {
    const plan = buildRowsClearPlan([3, 1], 0, columns.length - 1, more)
    expect(plan.edit.kind).toBe('clear')
    expect(plan.edit.updates.map((u) => `${u.rowId}:${u.columnId}`)).toEqual([
      'c:name',
      'c:qty',
      'c:cost',
      'a:name',
      'a:qty',
      'a:cost',
    ])
    expect(plan.selection).toEqual({ top: 1, bottom: 3, left: 0, right: 3 })
  })
})

describe('formula cells (estimate-cell-formulas.md CF11)', () => {
  const formulas: Record<string, string> = { a: '[Height] * 2' }
  const editor = (scope: string): GridFormulaEditor => ({
    render: () => null,
    clipScope: scope,
    formulaOf: (row, columnId) => (columnId === 'cost' ? (formulas[row.id] ?? null) : null),
    refusal: (row) => (row.id === 'locked' ? 'No formula here.' : null),
  })
  const withEditor = (scope: string): GridColumn[] =>
    columns.map((column) =>
      column.id === 'cost'
        ? { ...column, field: { ...column.field, formula: editor(scope) } }
        : column,
    )
  const scoped = (scope: string, extra: GridRow[] = []): GridData => {
    const cols = withEditor(scope)
    const list = [line('a', 'Alpha', 10), line('b', 'Beta', 20), line('c', 'Gamma', 30), ...extra]
    return {
      rows: list,
      columns: cols,
      index: buildGridIndex(
        list.map((r) => r.id),
        cols.map((c) => c.id),
      ),
      isEditable: (row) => row.kind === 'line',
    }
  }
  const cell = (d: GridData, r: number, c: number) =>
    endpointAt(d.index, r, c) as NonNullable<ReturnType<typeof endpointAt>>

  it('a copy carries the formula and its scope, in the stash and the HTML', () => {
    const d = scoped('est-1')
    const { html, rows: payloads } = buildCopy(singleRange(cell(d, 0, 2)), d)
    expect(payloads[0][0].formula).toEqual({ text: '[Height] * 2', scope: 'est-1', from: 'a' })
    expect(html).toContain(
      'data-auxx-formula="[Height] * 2" data-auxx-formula-scope="est-1" data-auxx-formula-row="a"',
    )
    // Another tab reads the formula back from the HTML beside the TSV.
    const read = parseClipboardRows('10\n', html)
    expect(read[0][0]).toEqual({
      display: '10',
      formula: { text: '[Height] * 2', scope: 'est-1', from: 'a' },
    })
  })

  it('a paste in the same scope writes the formula; another scope, the value', () => {
    const d = scoped('est-1')
    const copied = [
      [
        {
          display: '$10.00',
          raw: 10,
          fieldType: 'money',
          formula: { text: '[Height] * 2', scope: 'est-1' },
        },
      ],
    ]
    const same = buildPastePlan(copied, singleRange(cell(d, 1, 2)), d)
    expect(same.edit.updates).toEqual([
      { rowId: 'b', columnId: 'cost', value: { formula: '[Height] * 2' } },
    ])
    const other = scoped('est-2')
    const elsewhere = buildPastePlan(copied, singleRange(cell(other, 1, 2)), other)
    expect(elsewhere.edit.updates).toEqual([{ rowId: 'b', columnId: 'cost', value: 10 }])
  })

  it('a fill copies the formula; a cell that refuses one takes the value', () => {
    const d = scoped('est-1', [line('locked', 'Locked', 0)])
    const plan = buildFillPlan(
      { top: 0, bottom: 0, left: 2, right: 2 },
      { top: 0, bottom: 3, left: 2, right: 2 },
      d,
    )
    expect(plan.edit.updates).toEqual([
      { rowId: 'b', columnId: 'cost', value: { formula: '[Height] * 2' } },
      { rowId: 'c', columnId: 'cost', value: { formula: '[Height] * 2' } },
      { rowId: 'locked', columnId: 'cost', value: 10 },
    ])
  })

  it('a paste or a fill on another row moves the formula through the host (CF11 relocate)', () => {
    const d = scoped('est-1')
    const relocating: GridData = {
      ...d,
      columns: d.columns.map((column) =>
        column.field.formula
          ? {
              ...column,
              field: {
                ...column.field,
                formula: {
                  ...column.field.formula,
                  relocate: (text, from, to) => `${text} (${from}→${to})`,
                },
              },
            }
          : column,
      ),
    }
    const copied = [
      [{ display: '10', formula: { text: '[Height] * 2', scope: 'est-1', from: 'a' } }],
    ]
    expect(
      buildPastePlan(copied, singleRange(cell(relocating, 1, 2)), relocating).edit.updates,
    ).toEqual([{ rowId: 'b', columnId: 'cost', value: { formula: '[Height] * 2 (a→b)' } }])
    // Back onto the row it came from: as it is.
    expect(
      buildPastePlan(copied, singleRange(cell(relocating, 0, 2)), relocating).edit.updates,
    ).toEqual([{ rowId: 'a', columnId: 'cost', value: { formula: '[Height] * 2' } }])
    const fill = buildFillPlan(
      { top: 0, bottom: 0, left: 2, right: 2 },
      { top: 0, bottom: 1, left: 2, right: 2 },
      relocating,
    )
    expect(fill.edit.updates).toEqual([
      { rowId: 'b', columnId: 'cost', value: { formula: '[Height] * 2 (a→b)' } },
    ])
  })

  it('Delete clears a formula cell that shows no value (it failed)', () => {
    const d = scoped('est-1')
    const failed: GridData = {
      ...d,
      rows: d.rows.map((row) =>
        row.id === 'a' ? { ...row, values: { ...row.values, cost: null } } : row,
      ),
    }
    const plan = buildClearPlan(singleRange(cell(failed, 0, 2)), failed)
    expect(plan.edit.updates).toEqual([{ rowId: 'a', columnId: 'cost', value: null }])
  })
})
