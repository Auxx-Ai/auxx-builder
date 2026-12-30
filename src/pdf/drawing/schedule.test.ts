import { describe, expect, it } from 'vitest'
import {
  documentUnitOf,
  foldMark,
  guessScheduleKind,
  headersKey,
  headersOf,
  keyColumnOf,
  parseDoorDigits,
  parseLevelRange,
  parseSize,
  parseSizeSides,
  readSchedule,
  scheduleMarks,
  sideMm,
} from './schedule'

const DOORS = [
  ['MARK', 'SIZE', 'TYPE', 'FRAME', 'QTY', 'REMARKS'],
  ['101A', `3'-0" x 7'-0"`, 'D3', 'HM', '2', ''],
  ['102', `3'-6" x 7'-0"`, 'D1', 'HM', '1', 'PAIR'],
  ['103', '900 x 2100', 'D1', 'WD', '', ''],
]

describe('schedule kinds (DI-3)', () => {
  it('guesses the kind from the title, else from the headers', () => {
    expect(guessScheduleKind('DOOR SCHEDULE', DOORS)).toEqual({ kind: 'door', confidence: 'high' })
    expect(guessScheduleKind('DOOR HARDWARE SCHEDULE', DOORS).kind).toBe('hardware')
    expect(guessScheduleKind('ROOM FINISH SCHEDULE', DOORS).kind).toBe('finish')
    expect(guessScheduleKind(null, DOORS)).toEqual({ kind: 'door', confidence: 'medium' })
    expect(
      guessScheduleKind(null, [
        ['ROOM', 'FLOOR', 'BASE', 'WALLS', 'CEILING'],
        ['101', 'VCT', 'RB', 'PT-1', 'ACT'],
      ]).kind,
    ).toBe('finish')
    expect(
      guessScheduleKind('TYP. NOTES', [
        ['A', 'B'],
        ['1', '2'],
      ]),
    ).toEqual({
      kind: 'generic',
      confidence: 'low',
    })
    expect(
      guessScheduleKind(null, [
        ['LEVEL', 'C1', 'C2'],
        ['ROOF', '', ''],
        ['', '600x600', '700x700'],
        ['LEVEL 1', '', ''],
      ]).kind,
    ).toBe('column')
  })

  it('finds the key column and joins two header rows', () => {
    expect(keyColumnOf(['TYPE', 'MARK', 'SIZE'])).toBe(1)
    expect(keyColumnOf(['DOOR NO.', 'SIZE'])).toBe(0)
    expect(keyColumnOf(['QTY', 'TAG'])).toBe(1)
    expect(keyColumnOf(['DESCRIPTION', 'NOTES'])).toBe(-1)
    expect(
      headersOf([
        ['MARK', 'SIZE', '', 'FIRE RATING'],
        ['', 'WIDTH', 'HEIGHT', ''],
        ['1', `3'-0"`, `7'-0"`, '20 MIN'],
      ]),
    ).toEqual({ headers: ['MARK', 'SIZE WIDTH', 'SIZE HEIGHT', 'FIRE RATING'], headerRows: 2 })
    expect(headersOf(DOORS).headerRows).toBe(1)
  })

  it('parses sizes and level ranges', () => {
    expect(parseSize(`3'-0" x 7'-0"`)).toEqual([914.4, 2133.6])
    expect(parseSize('24"x36"')).toEqual([609.6, 914.4])
    expect(parseSize('24 x 36')).toEqual([609.6, 914.4])
    expect(parseSize('900 x 2100 x 45')).toEqual([900, 2100, 1143])
    expect(parseSize('24" DIA')).toEqual([609.6])
    expect(parseSize('HM')).toBeNull()
    expect(parseLevelRange('L1–P1')).toEqual({ from: 'L1', to: 'P1' })
    expect(parseLevelRange('ROOF-L33')).toEqual({ from: 'ROOF', to: 'L33' })
    expect(parseLevelRange('LEVEL 2 TO LEVEL 5')).toEqual({ from: 'LEVEL 2', to: 'LEVEL 5' })
    expect(parseLevelRange('12-3')).toBeNull()
  })
})

describe('readSchedule (DI-3, IL-68)', () => {
  it('reads a door schedule by mark with sizes and quantities', () => {
    const reading = readSchedule('DOOR SCHEDULE', DOORS)
    expect(reading).toMatchObject({
      kind: 'door',
      confidence: 'high',
      keyColumn: 'MARK',
      keyIndex: 0,
      quantityColumn: 'QTY',
      headerRows: 1,
    })
    expect(
      reading.rows.map((row) => [row.index, row.mark, row.widthMm, row.heightMm, row.quantity]),
    ).toEqual([
      [1, '101A', 914.4, 2133.6, 2],
      [2, '102', 1066.8, 2133.6, 1],
      [3, '103', 900, 2100, undefined],
    ])
    expect(reading.rows[0].values).toMatchObject({ TYPE: 'D3', FRAME: 'HM' })
    expect(scheduleMarks(reading)).toEqual(['101A', '102', '103'])
  })

  it('takes the kind and key column a finding gives', () => {
    const reading = readSchedule(null, DOORS, { kind: 'window', keyColumn: 'TYPE' })
    expect(reading).toMatchObject({ kind: 'window', confidence: 'high', keyColumn: 'TYPE' })
    expect(reading.rows.map((row) => row.mark)).toEqual(['D3', 'D1', 'D1'])
  })

  it('reads a beam schedule as width and depth per mark, with level ranges', () => {
    const reading = readSchedule('BEAM SCHEDULE', [
      ['MARK', 'SIZE', 'LEVELS', 'TOP REINF'],
      ['B1', '12x24', 'L2-L5', '(3) #8'],
      ['B2', '16"x30"', 'ROOF', '(4) #9'],
      ['MARK', 'SIZE', 'LEVELS', 'TOP REINF'],
      ['B3', '', '', ''],
    ])
    expect(reading.beams).toEqual([
      { mark: 'B1', widthMm: 304.8, depthMm: 609.6, size: '12x24' },
      { mark: 'B2', widthMm: 406.4, depthMm: 762, size: '16"x30"' },
      { mark: 'B3', widthMm: null, depthMm: null, size: null },
    ])
    expect(reading.rows[0].levels).toEqual({ from: 'L2', to: 'L5' })
    expect(reading.rows.map((row) => row.mark)).toEqual(['B1', 'B2', 'B3'])
  })

  it('keeps the width of a size whose depth varies, with the depth as written', () => {
    expect(parseSizeSides('48" x VARIES')).toEqual({
      sides: [1219.2, null],
      words: [null, 'VARIES'],
    })
    expect(parseSize('48" x VARIES')).toBeNull()
    expect(parseSizeSides('VARIES x VARIES')).toBeNull()
    // RY8: a side that is neither a length nor a word is named unread; the others still read.
    expect(parseSizeSides('48" x 2#')).toEqual({
      sides: [1219.2, null],
      words: [null, null],
      unread: ['2#'],
    })
    expect(parseSize('48" x 2#')).toBeNull()
    const reading = readSchedule('BEAM SCHEDULE', [
      ['MARK', 'SIZE', 'TOP REINF'],
      ['B1', '48" x VARIES', '(4) #9'],
      ['B2', '24 x 36', '(3) #8'],
    ])
    expect(reading.beams).toEqual([
      { mark: 'B1', widthMm: 1219.2, depthMm: null, size: '48" x VARIES', depthVaries: 'VARIES' },
      { mark: 'B2', widthMm: 609.6, depthMm: 914.4, size: '24 x 36' },
    ])
    expect(reading.rows[0].varies).toEqual({ depth: 'VARIES' })
    // A depth column written as a word.
    const columns = readSchedule('BEAM SCHEDULE', [
      ['MARK', 'WIDTH', 'DEPTH'],
      ['B4', '600', 'SEE PLAN'],
    ])
    expect(columns.beams).toEqual([
      { mark: 'B4', widthMm: 600, depthMm: null, size: null, depthVaries: 'SEE PLAN' },
    ])
  })

  it('reads widths and depths from their own columns', () => {
    const reading = readSchedule('LINTEL SCHEDULE', [
      ['MARK', 'WIDTH', 'DEPTH', 'FROM', 'TO'],
      ['L1', '200', '300 mm', 'L1', 'L3'],
    ])
    expect(reading.beams).toEqual([{ mark: 'L1', widthMm: 200, depthMm: 300, size: null }])
    expect(reading.rows[0].levels).toEqual({ from: 'L1', to: 'L3' })
  })

  it('reads a column schedule as segments per mark with their bars', () => {
    const reading = readSchedule('CONCRETE COLUMN SCHEDULE', [
      ['LEVEL', 'ATTR', 'C1', 'C2'],
      ['ROOF', 'SIZE', '', ''],
      ['', 'REINF', '(8) #7', ''],
      ['LEVEL 9', 'SIZE', '24"x24"', '18"x18"'],
      ['', 'REINF', '(12) #9', '(4) #8'],
      ['LEVEL 1', '', '', ''],
    ])
    expect(reading.kind).toBe('column')
    expect(reading.columns).toEqual([
      {
        mark: 'C1',
        fromLevel: 'LEVEL 1',
        toLevel: 'LEVEL 9',
        size: '24"x24"',
        widthMm: 609.6,
        depthMm: 609.6,
        reinf: '(12) #9',
      },
      {
        mark: 'C1',
        fromLevel: 'LEVEL 9',
        toLevel: 'ROOF',
        size: '24"x24"',
        widthMm: 609.6,
        depthMm: 609.6,
        reinf: '(8) #7',
      },
      {
        mark: 'C2',
        fromLevel: 'LEVEL 1',
        toLevel: 'ROOF',
        size: '18"x18"',
        widthMm: 457.2,
        depthMm: 457.2,
        reinf: '(4) #8',
      },
    ])
    expect(scheduleMarks(reading)).toEqual(['C1', 'C2'])
  })

  it('folds marks for matching', () => {
    expect(foldMark('c-3')).toBe(foldMark('C3'))
    expect(foldMark('101 A')).toBe('101A')
  })
})

describe('header rows (DI-10: scored, not capped at two)', () => {
  it('reads three header rows, a group heading over its sides, and keys on MARK', () => {
    const rows = [
      ['DOOR', 'DOOR SIZE', '', '', 'FRAME', 'FIRE'],
      ['', 'WIDTH', 'HEIGHT', 'THK', 'TYPE', 'RATING'],
      ['MARK', '', '', '', '', '(MIN)'],
      ['201', `3'-0"`, `7'-0"`, '1 3/4"', 'HM1', '20'],
    ]
    expect(headersOf(rows)).toEqual({
      headers: [
        'DOOR MARK',
        'DOOR SIZE WIDTH',
        'DOOR SIZE HEIGHT',
        'DOOR SIZE THK',
        'FRAME TYPE',
        'FIRE RATING (MIN)',
      ],
      headerRows: 3,
    })
    const reading = readSchedule('DOOR SCHEDULE', rows)
    expect(reading.keyColumn).toBe('DOOR MARK')
    expect(reading.rows[0]).toMatchObject({ mark: '201', widthMm: 914.4, heightMm: 2133.6 })
  })

  it('takes a heading with digits ("2 HR") and units in brackets as header rows', () => {
    const { headerRows } = headersOf([
      ['WINDOW', 'ROUGH OPENING', '', 'FIRE'],
      ['MARK', 'WIDTH', 'HEIGHT', 'RATING'],
      ['', '', '', '2 HR'],
      ['', '(IN)', '(IN)', ''],
      ['W1', '48', '60', '-'],
    ])
    expect(headerRows).toBe(4)
  })

  it('leaves body rows of words alone (a finish schedule keyed by room name)', () => {
    expect(
      headersOf([
        ['ROOM', 'FLOOR', 'BASE', 'WALLS', 'CEILING'],
        ['OFFICE', 'CARPET', 'RUBBER BASE', 'PAINT', 'ACT'],
        ['LOBBY', 'TILE', 'TILE', 'PAINT', 'GYP'],
      ]).headerRows,
    ).toBe(1)
  })

  it('keys a door schedule on DOOR LOCATION before DOOR TYPE', () => {
    expect(keyColumnOf(['Door Location', 'Door Configuration', 'Door Door Type'])).toBe(0)
  })
})

describe('size notations and units (DI-10)', () => {
  it('reads feet and inches with a dash only, inches with a fraction, and units written', () => {
    expect(parseSize('3-0 X 7-0')).toEqual([914.4, 2133.6])
    expect(parseSize('2-8 x 6-8')).toEqual([812.8, 2032])
    expect(sideMm('1-3/4')).toBeCloseTo(44.45, 6)
    expect(sideMm('45mm')).toBe(45)
    expect(sideMm('2.1 m')).toBe(2100)
  })

  it("reads a pair door's leaf size and the four-digit door size", () => {
    expect(parseSize(`PR 3'-0" x 7'-0"`)).toEqual([914.4, 2133.6])
    expect(parseDoorDigits('3070')).toEqual([914.4, 2133.6])
    expect(parseDoorDigits('2868')).toEqual([812.8, 2032])
    expect(parseDoorDigits('12')).toBeNull()
  })

  it('reads bare numbers in the unit given: metres, millimetres or inches', () => {
    expect(parseSize('0.9 x 2.1')).toEqual([900, 2100])
    expect(parseSize('0.9 x 2.1', 'in')).toEqual([22.86, 53.34])
    expect(sideMm('45', 'mm')).toBe(45)
    expect(sideMm('45', 'in')).toBeCloseTo(1143, 6)
    // Without a unit: inches below 100, millimetres from 100 (as before).
    expect(sideMm('45')).toBeCloseTo(1143, 6)
    expect(sideMm('600')).toBe(600)
  })

  it("reads bare numbers in the row's unit, the header's, the schedule's or the document's", () => {
    const reading = readSchedule('DOOR SCHEDULE', [
      ['MARK', 'SIZE', 'THK', 'LEAF (MM)'],
      ['D3', '900 x 2100', '45', ''],
      ['D4', `3'-0" x 7'-0"`, '1 3/4"', '40'],
      ['D6', `3'-0" x 7'-0"`, '2', ''],
    ])
    expect(reading.rows[0].thicknessMm).toBe(45)
    expect(reading.rows[1].thicknessMm).toBeCloseTo(44.45, 6)
    expect(reading.rows[2].thicknessMm).toBeCloseTo(50.8, 6)
    const metric = readSchedule(
      'COLUMN SCHEDULE',
      [
        ['MARK', 'WIDTH', 'DEPTH'],
        ['C1', '45', '60'],
      ],
      { unit: 'metric' },
    )
    expect(metric.rows[0]).toMatchObject({ widthMm: 45, depthMm: 60 })
  })

  it("derives a document's unit from its tables' cells, when one system clearly leads", () => {
    const imperial = {
      rows: [
        ['MARK', 'SIZE'],
        ['1', `3'-0" x 7'-0"`],
        ['2', `3'-6" x 7'-0"`],
        ['3', '2\'-8" x 7\'-0"'],
      ],
    }
    const metric = {
      rows: [
        ['MARK', 'SIZE'],
        ['1', '900 x 2100'],
        ['2', '1000 x 2100'],
        ['3', '45mm'],
      ],
    }
    expect(documentUnitOf([imperial])).toBe('imperial')
    expect(documentUnitOf([metric])).toBe('metric')
    expect(documentUnitOf([imperial, metric])).toBeNull()
    expect(documentUnitOf([{ rows: [['MARK'], ['1']] }])).toBeNull()
  })
})

describe('continued schedules (DI-10)', () => {
  it('know each other by their headers, case and punctuation aside', () => {
    expect(headersKey(['MARK', 'SIZE', 'TYPE'])).toBe(headersKey(['Mark', 'Size', 'Type.']))
    expect(headersKey(['MARK', 'Column 2'])).toBe('')
  })
})

describe('bars and bar bending schedules (DI-10)', () => {
  it('reads the bars of reinforcement columns', () => {
    const reading = readSchedule('CONCRETE BEAM SCHEDULE', [
      ['MARK', 'SIZE', 'BOTTOM BARS', 'TOP BARS', 'STIRRUPS', 'REMARKS'],
      ['B1', '18"x24"', '(4) #6', '(2) #5', '#4 @ 12"', 'HOOK AT END'],
    ])
    expect(
      reading.rows[0].bars?.map((bar) => [bar.column, bar.count, bar.size.label, bar.spacingMm]),
    ).toEqual([
      ['BOTTOM BARS', 4, '#6', undefined],
      ['TOP BARS', 2, '#5', undefined],
      ['STIRRUPS', undefined, '#4', 304.8],
    ])
  })

  it('reads a BS 8666 schedule: bar, total count from members × each, length in mm, shape', () => {
    const reading = readSchedule('BAR BENDING SCHEDULE', [
      [
        'MEMBER',
        'BAR MARK',
        'TYPE AND SIZE',
        'NO. OF MBRS',
        'NO. IN EACH',
        'TOTAL NO.',
        'LENGTH OF EACH BAR (MM)',
        'SHAPE CODE',
        'A',
        'B',
      ],
      ['F1', '01', 'H16', '4', '6', '', '2400', '21', '300', '1800'],
      ['F1', '02', 'H12', '4', '', '10', '950', '00', '', ''],
    ])
    expect(reading.kind).toBe('bar-bending')
    expect(reading.keyColumn).toBe('BAR MARK')
    expect(reading.rows[0]).toMatchObject({ mark: '01', quantity: 24, shape: '21' })
    expect(reading.rows[0].bars?.[0]).toMatchObject({
      size: { label: 'H16', diameterMm: 16 },
      count: 24,
      lengthMm: 2400,
    })
    expect(reading.rows[1].bars?.[0]).toMatchObject({ count: 10, lengthMm: 950 })
  })

  it('reads an imperial bar list: bare sizes are bar numbers, lengths feet and inches', () => {
    const reading = readSchedule(
      'REBAR SCHEDULE',
      [
        ['MARK', 'SIZE', 'NO.', 'LENGTH', 'TYPE'],
        ['A1', '5', '12', `10'-6"`, 'STR'],
      ],
      { unit: 'imperial' },
    )
    expect(reading.rows[0].bars?.[0]).toMatchObject({
      size: { label: '#5' },
      count: 12,
      lengthMm: 3200.4,
    })
  })
})

describe('footing schedules of the Ryan set (RY6, RY6b, RY8)', () => {
  it('keys a schedule on SYM., SYMB. or SYMBOL', () => {
    expect(keyColumnOf(['SYM.', 'SIZE', 'REINFORCING'])).toBe(0)
    expect(keyColumnOf(['SYMB', 'SIZE'])).toBe(0)
    expect(keyColumnOf(['DEPTH', 'FOOTING SYMBOL'])).toBe(1)
    const reading = readSchedule('FOOTING SCHEDULE', [
      ['SYM.', 'SIZE', 'REINFORCING'],
      ['F1', `4'-0" x 4'-0" x 1'-6"`, '(5) #5 E.W.'],
      ['F8', `8'-0" x 8'-0" x 2'-0"`, '(9) #6 E.W.'],
    ])
    expect(reading.kind).toBe('footing')
    expect(reading.keyColumn).toBe('SYM.')
    expect(reading.rows.map((row) => row.mark)).toEqual(['F1', 'F8'])
  })

  it('falls back to the first column whose cells mostly read as marks', () => {
    const rows = [
      ['NOTES', 'FTG', 'SIZE'],
      ['TYP.', 'F1', `4'-0" SQ.`],
      ['', 'F2', `5'-0" SQ.`],
      ['', 'F3', `6'-0" SQ.`],
    ]
    expect(keyColumnOf(headersOf(rows).headers, rows.slice(1))).toBe(1)
    expect(keyColumnOf(['A', 'B'], [['one', 'two']])).toBe(-1)
    expect(scheduleMarks(readSchedule('FOOTING SCHEDULE', rows))).toEqual(['F1', 'F2', 'F3'])
  })

  it("reads a footing's DEPTH column as its thickness, never its length", () => {
    const reading = readSchedule('FOOTING SCHEDULE', [
      ['MARK', 'WIDTH', 'LENGTH', 'DEPTH'],
      ['F1', `4'-0"`, `6'-0"`, `1'-6"`],
    ])
    expect(reading.rows[0]).toMatchObject({
      widthMm: 1219.2,
      lengthMm: 1828.8,
      thicknessMm: 457.2,
    })
    expect(reading.rows[0].depthMm).toBeUndefined()
    // A beam's DEPTH stays its depth.
    const beams = readSchedule('BEAM SCHEDULE', [
      ['MARK', 'WIDTH', 'DEPTH'],
      ['B1', '12', '24'],
    ])
    expect(beams.rows[0].depthMm).toBe(609.6)
  })

  it(`reads 10'-0' (a foot mark after the inches), also in a combined size`, () => {
    expect(sideMm(`10'-0'`)).toBeCloseTo(3048, 6)
    expect(parseSize(`10'-0' x 10'-0' x 2'-0'`)).toEqual([3048, 3048, 609.6])
    const reading = readSchedule('FOOTING SCHEDULE', [
      ['SYM.', 'SIZE'],
      ['F10', `10'-0' x 10'-0' x 2'-0'`],
      ['F11', `6'-0" x 6#-0" x 1'-6"`],
      ['F12', 'SEE PLAN'],
    ])
    const [f10, f11, f12] = reading.rows
    expect(f10).toMatchObject({ widthMm: 3048, depthMm: 3048, thicknessMm: 609.6 })
    expect(f10.sizeUnread).toBeUndefined()
    // A side not read: the others kept, the cell named.
    expect(f11).toMatchObject({ widthMm: 1828.8, thicknessMm: 457.2 })
    expect(f11.depthMm).toBeUndefined()
    expect(f11.sizeUnread).toEqual({ column: 'SIZE', text: `6'-0" x 6#-0" x 1'-6"` })
    expect(f12.sizeUnread).toEqual({ column: 'SIZE', text: 'SEE PLAN' })
  })
})
