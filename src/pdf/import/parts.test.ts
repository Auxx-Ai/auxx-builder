import { describe, expect, it } from 'vitest'
import type { PdfRawColumn } from '../../integrations/pdf/annotations'
import { DEFAULT_MARKUP_STATUSES } from '../model/document'
import { emptyGroupIds } from '../model/group'
import { customValuesOf, importColumns } from './columns'
import { splitExtraKeys } from './extra'
import { pageGroups } from './groups'
import {
  hasPdfReference,
  pdfDictToken,
  pdfNameToken,
  pdfStringToken,
  pdfValueToken,
} from './pdf-values'
import { repliesOf } from './replies'
import { rawAnnotation, sequentialIds } from './test-fixtures'

describe('PDF value syntax', () => {
  it('writes names, strings, numbers, arrays and dictionaries', () => {
    expect(pdfNameToken('Group Nesting#1')).toBe('/Group#20Nesting#231')
    expect(pdfStringToken('a (b) \\ c')).toBe('(a \\(b\\) \\\\ c)')
    expect(pdfStringToken('Ø')).toBe('<FEFF00D8>')
    expect(pdfValueToken([1, 0.125, 1e-12, true, null, { name: 'F' }, 'x'])).toBe(
      '[1 0.125 0 true null /F (x)]',
    )
    expect(pdfDictToken({ IID: 3, Index: [1, 2] })).toBe('<< /IID 3 /Index [1 2] >>')
    expect(pdfDictToken({})).toBe('<<>>')
    expect(pdfValueToken({ stream: {} })).toBeNull()
    expect(pdfValueToken([{ ref: '1 0 R' }])).toBeNull()
  })

  it('finds references in serialized values', () => {
    expect(hasPdfReference('12 0 R')).toBe(true)
    expect(hasPdfReference('[1 0 R 2 0 R]')).toBe(true)
    expect(hasPdfReference('<</S 3 0 R>>')).toBe(true)
    expect(hasPdfReference('[1 0 0 1 0 0]')).toBe(false)
    expect(hasPdfReference('(text)')).toBe(false)
  })
})

describe('splitExtraKeys', () => {
  it('keeps unmodeled keys verbatim and leaves modeled and structural ones out', () => {
    const raw = rawAnnotation({
      subtype: 'Square',
      contents: 'A comment on a rectangle',
      keys: [
        'Type',
        'Subtype',
        'Rect',
        'P',
        'AP',
        'NM',
        'Contents',
        'Sequence',
        'GroupNesting',
        'BSIColumnData',
        'StructParent',
      ],
      serialized: {
        Contents: '(A comment on a rectangle)',
        Sequence: '<<\n/IID 3\n/Index 2\n>>',
        GroupNesting: '[(Tower) (a)]',
        BSIColumnData: '[(X)]',
        StructParent: '4',
      },
    })
    const split = splitExtraKeys(raw, 'rectangle', { customColumns: true })
    expect(split).toEqual({
      extra: '<< /Contents (A comment on a rectangle) /Sequence <<\n/IID 3\n/Index 2\n>> >>',
      dropped: [],
      keepsAppearance: false,
    })
    // Without custom columns in the file, /BSIColumnData stays as it is.
    expect(splitExtraKeys(raw, 'rectangle', { customColumns: false }).extra).toContain(
      '/BSIColumnData [(X)]',
    )
    // A text box models its /Contents.
    expect(splitExtraKeys(raw, 'text-box', { customColumns: true }).extra).not.toContain('Contents')
  })

  it('resolves references from plain values, drops streams and flags drawing keys', () => {
    const raw = rawAnnotation({
      subtype: 'Polygon',
      keys: ['Subtype', 'PatternName', 'Pattern', 'Label', 'RC'],
      richText: '<body><p>x</p></body>',
      serialized: { PatternName: '(Concrete)', Pattern: '40 0 R', Label: '41 0 R', RC: '42 0 R' },
      bluebeam: {
        ...rawAnnotation().bluebeam,
        keys: { PatternName: 'Concrete', Pattern: { stream: {} }, Label: 'REBAR D-1' },
      },
    })
    const split = splitExtraKeys(raw, 'polygon', { customColumns: false })
    expect(split.extra).toBe(
      '<< /PatternName (Concrete) /Label (REBAR D-1) /RC (<body><p>x</p></body>) >>',
    )
    expect(split.dropped).toEqual(['Pattern'])
    expect(split.keepsAppearance).toBe(true)
    // A measurement models /Label.
    expect(splitExtraKeys(raw, 'measure-area', { customColumns: false }).extra).not.toContain(
      'Label',
    )
  })

  it('keeps the appearance of turned boxes and formatted rich text', () => {
    expect(
      splitExtraKeys(rawAnnotation({ rotationDeg: 30 }), 'rectangle', { customColumns: false })
        .keepsAppearance,
    ).toBe(true)
    expect(
      splitExtraKeys(rawAnnotation({ rotationDeg: 360 }), 'rectangle', { customColumns: false })
        .keepsAppearance,
    ).toBe(false)
    const plain = rawAnnotation({
      subtype: 'FreeText',
      richText: '<body><p style="font:Arial 10pt">a</p></body>',
    })
    expect(splitExtraKeys(plain, 'text-box', { customColumns: false }).keepsAppearance).toBe(false)
    const formatted = rawAnnotation({
      subtype: 'FreeText',
      richText: '<body><p>a <b>b</b></p></body>',
    })
    expect(splitExtraKeys(formatted, 'text-box', { customColumns: false }).keepsAppearance).toBe(
      true,
    )
  })
})

describe('custom columns', () => {
  const raw: PdfRawColumn[] = [
    {
      subtype: 'Formula',
      name: 'Perimeter',
      displayOrder: 0,
      format: null,
      precision: 2,
      expression: '[Length]',
      multiline: null,
      keys: { Subtype: { name: 'Formula' }, DisplayOrder: 0 },
    },
    {
      subtype: 'Text',
      name: 'Type',
      displayOrder: 1,
      format: null,
      precision: null,
      expression: null,
      multiline: false,
      keys: {},
    },
    {
      subtype: 'Number',
      name: 'Qty',
      displayOrder: 2,
      format: null,
      precision: 0,
      expression: null,
      multiline: null,
      keys: {},
    },
    {
      subtype: 'Choice',
      name: 'Phase',
      displayOrder: 3,
      format: null,
      precision: null,
      expression: null,
      multiline: null,
      keys: { Items: ['A', 'B'] },
    },
  ]

  it('reads columns by kind, keeps unmodeled keys, and merges with existing names', () => {
    const existing = [{ id: 'mine', name: 'type', kind: 'text' as const }]
    const { columns, byPosition } = importColumns(raw, existing, sequentialIds('col'))
    expect(columns).toEqual([
      { id: 'mine', name: 'type', kind: 'text' },
      {
        id: 'col-1',
        name: 'Perimeter',
        kind: 'formula',
        expression: '[Length]',
        decimals: 2,
        extra: '<< /DisplayOrder 0 >>',
      },
      { id: 'col-2', name: 'Qty', kind: 'number', decimals: 0 },
      { id: 'col-3', name: 'Phase', kind: 'choice', choices: ['A', 'B'] },
    ])
    expect(byPosition.map((c) => c?.id)).toEqual(['col-1', 'mine', 'col-2', 'col-3'])
  })

  it('reads values in column order, numbers from text, and adds unknown choices', () => {
    const { byPosition } = importColumns(raw, [], sequentialIds('col'))
    expect(customValuesOf(['12.5', 'Wall', '1,200', 'C'], byPosition)).toEqual({
      'col-2': 'Wall',
      'col-3': 1200,
      'col-4': 'C',
    })
    expect(byPosition[3]?.choices).toEqual(['A', 'B', 'C'])
    expect(customValuesOf(['', ' '], byPosition)).toBeUndefined()
    expect(customValuesOf(null, byPosition)).toBeUndefined()
  })
})

describe('replies', () => {
  it('makes comments in date order and the latest review state the status', () => {
    const statuses = DEFAULT_MARKUP_STATUSES.map((s) => ({ ...s }))
    const result = repliesOf(
      [
        rawAnnotation({
          subtype: 'Text',
          contents: 'second',
          createdAt: '2026-10-02T00:00:00.000Z',
          author: 'Bo',
        }),
        rawAnnotation({
          subtype: 'Text',
          contents: 'first',
          createdAt: '2026-10-01T00:00:00.000Z',
          author: '',
        }),
        rawAnnotation({
          subtype: 'Text',
          state: 'Accepted',
          stateModel: 'Review',
          modifiedAt: '2026-10-01T00:00:00.000Z',
        }),
        rawAnnotation({
          subtype: 'Text',
          state: 'Completed',
          stateModel: 'Review',
          modifiedAt: '2026-10-03T00:00:00.000Z',
        }),
        rawAnnotation({ subtype: 'Text', state: 'Marked', stateModel: 'Marked' }),
        rawAnnotation({ subtype: 'Text', contents: '' }),
      ],
      statuses,
      '2026-10-12T00:00:00.000Z',
      sequentialIds('c'),
    )
    expect(result.statusId).toBe('completed')
    expect(result.comments).toEqual([
      { id: 'c-2', author: 'Guest', text: 'first', createdAt: '2026-10-01T00:00:00.000Z' },
      { id: 'c-1', author: 'Bo', text: 'second', createdAt: '2026-10-02T00:00:00.000Z' },
    ])
  })

  it('adds a status for a state the document does not have', () => {
    const statuses = DEFAULT_MARKUP_STATUSES.map((s) => ({ ...s }))
    const result = repliesOf(
      [rawAnnotation({ subtype: 'Text', state: 'Approved by EOR', stateModel: 'Review' })],
      statuses,
      '2026-10-12T00:00:00.000Z',
      sequentialIds('s'),
    )
    expect(result.statusId).toBe('s-1')
    expect(statuses.at(-1)).toEqual({ id: 's-1', name: 'Approved by EOR' })
  })
})

describe('groups', () => {
  it('builds nested named groups, innermost membership, and drops empty ones', () => {
    const markupIds = new Map([
      [0, 'm0'],
      [1, 'm1'],
      [2, 'm2'],
    ])
    const { groups, groupOf } = pageGroups(
      'page-1',
      [
        {
          name: 'Post - 1/8" SCALE',
          headIndex: 0,
          memberIndexes: [0, 1],
          memberNms: [],
          rotationDeg: -90,
          groups: [
            {
              name: 'Leg',
              headIndex: 0,
              memberIndexes: [2, 1],
              memberNms: [],
              rotationDeg: null,
              groups: [],
            },
          ],
        },
        // Members that stayed drawn: the group is dropped.
        {
          name: null,
          headIndex: 5,
          memberIndexes: [5, 6],
          memberNms: [],
          rotationDeg: null,
          groups: [],
        },
      ],
      (index) => markupIds.get(index),
      sequentialIds('g'),
    )
    expect(groups).toEqual([
      { id: 'g-1', pageId: 'page-1', name: 'Post - 1/8" SCALE', rotationDeg: 270 },
      { id: 'g-2', pageId: 'page-1', name: 'Leg', parentGroupId: 'g-1', rotationDeg: 0 },
    ])
    expect([...groupOf]).toEqual([
      [2, 'g-2'],
      [1, 'g-2'],
      [0, 'g-1'],
    ])
    expect(emptyGroupIds({ groups, markups: [{ id: 'm0', groupId: 'g-1' }] }).size).toBe(1)
  })
})
