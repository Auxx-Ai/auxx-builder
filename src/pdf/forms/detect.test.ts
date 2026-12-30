import { describe, expect, it } from 'vitest'
import { FORM_AUTHORING } from '../../config/form-authoring-policy'
import {
  checkLikeHeader,
  detectFormFields,
  type FormDetectPage,
  formTextPieces,
  inFormReadingOrder,
  NO_TABLE_MESSAGE,
  TABLE_NO_HEADER_MESSAGE,
  TABLE_TOO_SMALL_MESSAGE,
  tableCellWidgetBox,
  tableFillProposals,
} from './detect'
import { testGrid, testLine, testRect, testRun } from './detect-test-fixtures'

const page = (patch: Partial<FormDetectPage>): FormDetectPage => ({
  pageId: 'p1',
  runs: [],
  segments: [],
  ...patch,
})

const summary = (proposals: ReturnType<typeof detectFormFields>) =>
  proposals.map((p) => `${p.kind}:${p.name}:${p.source}`)

describe('formTextPieces', () => {
  it('splits a run into text, underscores and checkbox glyphs by character share', () => {
    const pieces = formTextPieces([testRun('Name: ________ ☐ Yes', 10, 100, 4)])
    expect(pieces.map((p) => [p.kind, p.text])).toEqual(
      [
        ['text', 'Name:'],
        ['underscores', '________'],
        ['text', ''],
        ['glyph', '☐'],
        ['text', 'Yes'],
      ].filter(([, text]) => text),
    )
    const underscores = pieces.find((p) => p.kind === 'underscores')
    expect(underscores?.box.minX).toBeCloseTo(10 + 6 * 2)
    expect(underscores?.box.maxX).toBeCloseTo(10 + 14 * 2)
  })
})

describe('detectFormFields (FA30)', () => {
  it('proposes text fields on underscore runs of the text, named from the label', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Applicant name: ______________________', 20, 250),
          testRun('Phone: ____________  Email: ______________', 20, 240),
          testRun('Short __', 20, 230),
        ],
      }),
    )
    expect(summary(proposals)).toEqual([
      'text:applicant_name:underscore-text',
      'text:phone:underscore-text',
      'text:email:underscore-text',
    ])
    expect(proposals[0].tooltip).toBe('Applicant name')
    const box = proposals[0].box
    expect(box.maxY - box.minY).toBeGreaterThanOrEqual(FORM_AUTHORING.detect.textHeightMinMm)
    expect(box.minX).toBeGreaterThan(20)
  })

  it('proposes text fields on free-standing linework underlines with a label, not on rules', () => {
    const proposals = detectFormFields(
      page({
        runs: [testRun('Contractor:', 20, 200), testRun('Signature', 30, 176)],
        segments: [
          testLine(42, 199.5, 120, 199.5),
          // A signature line with its caption below.
          testLine(30, 181, 100, 181),
          // A section rule across the page, no label.
          testLine(10, 140, 200, 140),
          // A box's side is not an underline.
          ...testRect(130, 195, 190, 203),
        ],
      }),
    )
    const lines = proposals.filter((p) => p.source === 'underscore-line')
    expect(lines.map((p) => p.name)).toEqual(['contractor', 'signature'])
  })

  it('does not take an underline with text sitting on it', () => {
    const proposals = detectFormFields(
      page({
        runs: [testRun('SECTION HEADING', 20, 150.5)],
        segments: [testLine(20, 150, 80, 150)],
      }),
    )
    expect(proposals).toEqual([])
  })

  it('proposes text fields on empty rectangles of form height with a label beside', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Permit no.:', 20, 101),
          testRun('Notes', 20, 81),
          testRun('Filled:', 20, 61),
          testRun('ABC-123', 52, 61),
        ],
        segments: [
          ...testRect(50, 99, 120, 106),
          // Too tall for a field: a notes area.
          ...testRect(50, 70, 120, 92),
          // Holds text: not empty.
          ...testRect(50, 59, 120, 66),
          // No label beside.
          ...testRect(150, 40, 190, 46),
        ],
      }),
    )
    expect(summary(proposals)).toEqual(['text:permit_no:rectangle'])
    expect(proposals[0].box).toEqual({
      minX: 50 + FORM_AUTHORING.boxInsetMm,
      minY: 99 + FORM_AUTHORING.boxInsetMm,
      maxX: 120 - FORM_AUTHORING.boxInsetMm,
      maxY: 106 - FORM_AUTHORING.boxInsetMm,
    })
  })

  it('proposes checkboxes on small empty squares and on ☐ and □ glyphs', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Approved', 26, 100),
          testRun('☐ Residential', 20, 80),
          testRun('□ Commercial', 80, 80),
          testRun('Too big', 51, 61),
        ],
        segments: [
          ...testRect(20, 99.5, 24, 103.5),
          // 8 mm: above the checkbox range, not a checkbox (and too short for a text field).
          ...testRect(40, 58, 48, 66),
          // 2 mm: below the range.
          ...testRect(150, 99.5, 152, 101.5),
        ],
      }),
    )
    expect(summary(proposals)).toEqual([
      'checkbox:approved:square',
      'checkbox:residential:glyph',
      'checkbox:commercial:glyph',
    ])
    const square = proposals[0].box
    expect(square).toEqual({ minX: 20, minY: 99.5, maxX: 24, maxY: 103.5 })
  })

  it('reads a label with a colon far left of an underline, with nothing between them', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Date:', 20, 200),
          // No colon: a room name or a note beside some line.
          testRun('BATH', 20, 180),
          // An upright line between: another cell, or a title block's border.
          testRun('Scale:', 20, 160),
          // Farther than a form's label column.
          testRun('See:', 20, 140),
        ],
        segments: [
          testLine(80, 199.5, 190, 199.5),
          testLine(80, 179.5, 190, 179.5),
          testLine(80, 159.5, 190, 159.5),
          testLine(60, 150, 60, 170),
          testLine(140, 139.5, 190, 139.5),
        ],
      }),
    )
    expect(summary(proposals)).toEqual(['text:date:underscore-line'])
  })

  it('takes an 18 pt square as a checkbox only standing alone with its label', () => {
    const side = 6.35
    const grid = testGrid(20, 60, [side, side, 60], [side, side])
    const proposals = detectFormFields(
      page({
        runs: [testRun('Rebar', 28, 101), testRun('Item', 34, 55)],
        segments: [
          ...testRect(20, 99.5, 20 + side, 99.5 + side),
          // A column on a plan: no label.
          ...testRect(120, 99.5, 120 + side, 99.5 + side),
          // A table's narrow columns, text in the next cell.
          ...grid.segments,
        ],
      }),
    )
    expect(summary(proposals)).toEqual(['checkbox:rebar:square'])
  })

  it('proposes a multiline field on a tall empty box alone with a label ending in a colon', () => {
    const notes = (label: ReturnType<typeof testRun>, extra: Partial<FormDetectPage> = {}) =>
      detectFormFields(
        page({
          runs: [label, ...(extra.runs ?? [])],
          segments: [...testRect(50, 60, 190, 104), ...(extra.segments ?? [])],
          circles: extra.circles,
        }),
      )
    for (const label of [testRun('Notes:', 30, 97), testRun('Notes:', 50, 106)]) {
      const [proposal, ...rest] = notes(label)
      expect(rest).toEqual([])
      expect(proposal).toMatchObject({ kind: 'text', name: 'notes', multiline: true })
    }
    const left = testRun('Notes:', 30, 97)
    const refused = {
      'no colon': notes(testRun('DETAIL 1', 30, 97)),
      'label far above': notes(testRun('Notes:', 50, 120)),
      'text inside': notes(left, { runs: [testRun('Pour at 7', 60, 80)] }),
      'a drawing inside': notes(left, { segments: [testLine(60, 70, 120, 95)] }),
      'a circle inside': notes(left, { circles: [{ center: { x: 90, y: 80 }, radiusMm: 9 }] }),
      'a cell of a title block': notes(left, { segments: testRect(190, 60, 220, 104) }),
    }
    for (const [why, proposals] of Object.entries(refused)) expect(proposals, why).toEqual([])
  })

  it('proposes radio buttons on small circles, grouped by row with values from the labels', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Occupancy:', 10, 99),
          testRun('Owner', 45, 99),
          testRun('Tenant', 75, 99),
          testRun('Delivery', 10, 60),
          testRun('Mail', 25, 49),
          testRun('Pickup', 25, 41),
        ],
        circles: [
          { center: { x: 41, y: 100 }, radiusMm: 1.75 },
          { center: { x: 71, y: 100 }, radiusMm: 1.75 },
          // A column group under "Delivery".
          { center: { x: 21, y: 50 }, radiusMm: 2 },
          { center: { x: 21, y: 42 }, radiusMm: 2 },
          // A big circle: no radio.
          { center: { x: 150, y: 150 }, radiusMm: 10 },
        ],
      }),
    )
    expect(proposals.map((p) => [p.kind, p.name, p.onValue])).toEqual([
      ['radio', 'occupancy', 'Owner'],
      ['radio', 'occupancy', 'Tenant'],
      ['radio', 'delivery', 'Mail'],
      ['radio', 'delivery', 'Pickup'],
    ])
    expect(proposals[0].group).toBe(proposals[1].group)
    expect(proposals[2].group).not.toBe(proposals[0].group)
  })

  it('never proposes dropdowns and skips boxes already holding a field', () => {
    const proposals = detectFormFields(
      page({
        runs: [testRun('Name: ______________________', 20, 250), testRun('City:', 20, 101)],
        segments: testRect(50, 99, 120, 106),
        fieldBoxes: [{ minX: 50, minY: 99.5, maxX: 120, maxY: 105.5 }],
      }),
    )
    expect(summary(proposals)).toEqual(['text:name:underscore-text'])
    expect(proposals.every((p) => p.kind !== ('dropdown' as string))).toBe(true)
  })

  it('names against the taken names and keeps proposals apart', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Name: ______________________', 20, 250),
          testRun('Name: ______________________', 20, 240),
        ],
      }),
      { taken: ['name'] },
    )
    expect(proposals.map((p) => p.name)).toEqual(['name_2', 'name_3'])
    expect(proposals.map((p) => p.id)).toEqual(['p1:1', 'p1:2'])
  })

  it('reads a whole form in reading order', () => {
    const proposals = detectFormFields(
      page({
        runs: [
          testRun('Owner: ____________________', 20, 260),
          testRun('Date: __________', 120, 260),
          testRun('Address:', 20, 241),
          testRun('☐ New ☐ Alteration', 20, 220),
        ],
        segments: testRect(45, 239, 180, 246),
      }),
    )
    expect(proposals.map((p) => p.name)).toEqual(['owner', 'date', 'address', 'new', 'alteration'])
  })
})

describe('tableFillProposals (FA31)', () => {
  // A 4-column, 5-row table: header and four empty rows; "Done" is a narrow check column.
  const grid = testGrid(20, 200, [12, 60, 25, 12], [8, 7, 7, 7, 7])
  const header = [
    testRun('No.', 22, 194),
    testRun('Description', 34, 194),
    testRun('Qty', 94, 194),
    testRun('Done', 117.5, 194, 2.5),
  ]
  const at = (column: number, row: number) => ({
    x: (grid.xs[column] + grid.xs[column + 1]) / 2,
    y: (grid.ys[row] + grid.ys[row + 1]) / 2,
  })

  it('proposes one field per empty cell under the header, named {header}_{row}', () => {
    const result = tableFillProposals(page({ runs: header, segments: grid.segments }), at(1, 2))
    if (!result.ok) throw new Error(result.reason)
    expect(result.columns.map((c) => [c.name, c.kind])).toEqual([
      ['no', 'text'],
      ['description', 'text'],
      ['qty', 'text'],
      ['done', 'checkbox'],
    ])
    expect(result.proposals).toHaveLength(16)
    expect(result.proposals.slice(0, 4).map((p) => p.name)).toEqual([
      'no_1',
      'description_1',
      'qty_1',
      'done_1',
    ])
    expect(result.proposals.at(-1)?.name).toBe('done_4')
    expect(result.proposals[1].tooltip).toBe('Description 1')
    const check = result.proposals[3]
    expect(check.kind).toBe('checkbox')
    expect(check.box.maxX - check.box.minX).toBeLessThanOrEqual(
      FORM_AUTHORING.detect.checkboxSideMaxMm,
    )
    expect(check.table).toMatchObject({ column: 3, row: 1, header: 'Done' })
  })

  it('skips cells with text and cells already holding a field', () => {
    const runs = [...header, testRun('1', 24, 186), testRun('Footing', 34, 186)]
    const field = tableCellWidgetBox(
      { minX: grid.xs[2], minY: grid.ys[3], maxX: grid.xs[3], maxY: grid.ys[2] },
      'text',
    )
    const result = tableFillProposals(
      page({ runs, segments: grid.segments, fieldBoxes: [field] }),
      at(0, 0),
    )
    if (!result.ok) throw new Error(result.reason)
    const names = result.proposals.map((p) => p.name)
    expect(names).not.toContain('no_1')
    expect(names).not.toContain('description_1')
    expect(names).not.toContain('qty_2')
    expect(names).toContain('qty_1')
    expect(result.proposals).toHaveLength(13)
  })

  it('takes a title row above the header as no header, and uses the next row', () => {
    const title = testGrid(20, 210, [121], [10])
    const result = tableFillProposals(
      page({
        runs: [...header, testRun('Inspection log', 22, 203)],
        segments: [...title.segments, ...grid.segments],
      }),
      at(2, 3),
    )
    if (!result.ok) throw new Error(result.reason)
    expect(result.columns.map((c) => c.name)).toEqual(['no', 'description', 'qty', 'done'])
    expect(result.proposals).toHaveLength(16)
  })

  it('gives reasons outside a table, for one row, and without a header', () => {
    expect(
      tableFillProposals(page({ segments: grid.segments, runs: header }), { x: 5, y: 5 }),
    ).toEqual({
      ok: false,
      reason: NO_TABLE_MESSAGE,
    })
    const single = testGrid(20, 100, [30, 30], [8])
    expect(tableFillProposals(page({ segments: single.segments }), { x: 30, y: 96 })).toEqual({
      ok: false,
      reason: TABLE_TOO_SMALL_MESSAGE,
    })
    expect(tableFillProposals(page({ segments: grid.segments }), at(1, 1))).toEqual({
      ok: false,
      reason: TABLE_NO_HEADER_MESSAGE,
    })
  })

  it('names columns without a header by number and against taken names', () => {
    const runs = header.filter((run) => run.text !== 'Qty')
    const result = tableFillProposals(page({ runs, segments: grid.segments }), at(1, 1), {
      taken: ['no_1'],
    })
    if (!result.ok) throw new Error(result.reason)
    expect(result.columns[2].name).toBe('column_3')
    expect(result.proposals[0].name).toBe('no_2')
  })
})

describe('helpers', () => {
  it('reads check-like headers', () => {
    expect(checkLikeHeader('Done')).toBe(true)
    expect(checkLikeHeader(' Y/N ')).toBe(true)
    expect(checkLikeHeader('✓')).toBe(true)
    expect(checkLikeHeader('Description')).toBe(false)
  })

  it('orders boxes in rows top to bottom, left to right', () => {
    const boxes = [
      { minX: 50, minY: 10, maxX: 60, maxY: 15 },
      { minX: 10, minY: 10.5, maxX: 20, maxY: 15.5 },
      { minX: 10, minY: 30, maxX: 20, maxY: 35 },
    ]
    expect(inFormReadingOrder(boxes, (b) => b)).toEqual([boxes[2], boxes[1], boxes[0]])
  })
})
