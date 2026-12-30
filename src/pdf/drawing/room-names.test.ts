import { describe, expect, it } from 'vitest'
import { textPhrases } from './text-phrases'
import { isRoomNameText, readRoomName, roomNameIn, roomTags } from './room-names'
import { centredRun, run } from './test-fixtures'

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
]
const part = { outer: square(0, 0, 100), inner: [square(70, 70, 10)] }

describe('roomNameIn (FA-5, F4)', () => {
  it('reads the name inside the part', () => {
    const runs = [centredRun('KITCHEN', 50, 50, 3.5), centredRun('LOBBY', 150, 50, 3.5)]
    expect(roomNameIn(part, { runs })).toBe('KITCHEN')
  })

  it('joins a room number line below or above', () => {
    const below = [centredRun('OFFICE', 50, 50, 3.5), centredRun('204', 50, 45, 2.5)]
    expect(readRoomName(part, { runs: below })).toMatchObject({
      text: 'OFFICE 204',
      name: 'OFFICE',
      number: '204',
    })
    const above = [centredRun('B-104', 50, 55, 2.5), centredRun('STORAGE', 50, 50, 3.5)]
    expect(roomNameIn(part, { runs: above })).toBe('STORAGE B-104')
    const oneLine = [centredRun('OFFICE 204', 50, 50, 3.5)]
    expect(roomNameIn(part, { runs: oneLine })).toBe('OFFICE 204')
  })

  it('joins stacked name lines of one height', () => {
    const runs = [
      centredRun('MECHANICAL', 50, 55, 3),
      centredRun('ROOM', 50, 50, 3),
      centredRun('110', 50, 45, 2.5),
    ]
    expect(roomNameIn(part, { runs })).toBe('MECHANICAL ROOM 110')
  })

  it('takes the name, not a dimension or room size inside the part', () => {
    const runs = [
      centredRun(`12'-6"`, 30, 20, 4),
      centredRun(`12'-0" x 14'-6"`, 50, 40, 2.5),
      centredRun('BEDROOM', 50, 50, 3),
    ]
    expect(roomNameIn(part, { runs })).toBe('BEDROOM')
    expect(roomNameIn(part, { runs: [centredRun('3600', 50, 50, 4)] }, { bare: 'mm' })).toBeNull()
  })

  it('skips a door tag, a level and an area', () => {
    const runs = [
      centredRun('101A', 10, 10, 4),
      centredRun('EL. 100\'-0"', 30, 30, 4),
      centredRun('250 SF', 50, 40, 4),
      centredRun('TOILET', 50, 50, 3),
    ]
    expect(roomNameIn(part, { runs })).toBe('TOILET')
    // The door tag below the name is no room number: it is not stacked under it.
    expect(
      roomNameIn(part, { runs: [centredRun('LOBBY', 50, 50, 3), centredRun('D3', 20, 20, 3)] }),
    ).toBe('LOBBY')
  })

  it('returns null with no text, or text only outside the part or in an island', () => {
    expect(roomNameIn(part, { runs: [] })).toBeNull()
    expect(roomNameIn(part, { runs: [centredRun('SHAFT', 75, 75, 2)] })).toBeNull()
    expect(roomNameIn(part, { runs: [run('HALL', 120, 50, 3)] })).toBeNull()
  })

  it('prefers a room label reading inside the part', () => {
    const runs = [centredRun('KITCHEN', 50, 50, 3.5)]
    expect(
      readRoomName(part, { runs }, { labels: [{ text: 'Kitchen  1.02', at: { x: 40, y: 40 } }] }),
    ).toMatchObject({ text: 'Kitchen 1.02', source: 'label' })
  })

  it('reads turned text along its own up direction', () => {
    const runs = [run('OFFICE', 50, 30, 3.5, 90), run('204', 55, 33, 2.5, 90)]
    expect(roomNameIn(part, { runs })).toBe('OFFICE 204')
  })

  it('tells names from other text', () => {
    expect(isRoomNameText('TOILET')).toBe(true)
    expect(isRoomNameText('BOILER RM')).toBe(true)
    expect(isRoomNameText('T.O. SLAB')).toBe(false)
    expect(isRoomNameText('C1')).toBe(false)
    expect(isRoomNameText('TYP.')).toBe(false)
    expect(isRoomNameText('23.5 m²')).toBe(false)
    for (const note of ['DW', 'SMALL CAR', 'WALK-OFF MAT', 'PROPERTY LINE'])
      expect(isRoomNameText(note), note).toBe(false)
  })

  it('takes a name with its number, or a name numbered in itself, for a room tag', () => {
    const runs = [
      centredRun('OFFICE', 50, 50, 3),
      centredRun('204', 50, 45, 2.5),
      centredRun('STAIR 2', 120, 50, 3),
      centredRun('LOUNGE', 200, 50, 3),
      // A dimension on its own.
      centredRun('110', 300, 50, 2.5),
    ]
    const tags = roomTags(textPhrases(runs))
    expect(tags).toHaveLength(2)
    expect(tags.map((tag) => Math.round(tag.x)).sort((a, b) => a - b)).toEqual([50, 120])
  })

  it('takes no drafting text, equipment, mark or reference for a name or a tag', () => {
    const notes = [
      'TO',
      'ALIGN',
      'V.I.F.',
      '(E) V.I.F.',
      'SIM, OPP',
      'DOOR',
      'WOOD',
      'WOOD BLOCK FLOORING',
      'SOFFIT ABOVE',
      'FEC 1',
      'FEC\u00071',
      'FEC-1',
      'BP 9',
      'BP 9 H3D3',
      'RFI R2',
      'H6D4',
      'GRILLES M2.02',
      'INSTALL LEVELING UNDERLAYMENT',
      'SEE A5.01',
      'PUMPS,',
      'OPEN TO BELOW',
    ]
    for (const note of notes) {
      expect(isRoomNameText(note), note).toBe(false)
      const runs = [centredRun(note, 50, 50, 3), centredRun('204', 50, 45, 3)]
      expect(roomTags(textPhrases(runs)), note).toEqual([])
    }
    const names = [
      'WOOD SHOP',
      'ELEC. CLOSET',
      'EQUIPMENT ROOM',
      'MEP',
      'EMR',
      'WC',
      'Suite 323',
      'STAIR 2',
      'RETAIL 4',
      'PEV1',
      'GALLERY AND EVENTS',
      'Küche',
      'BAD 2',
      'TRASH/RECYCLE',
    ]
    for (const name of names) expect(isRoomNameText(name), name).toBe(true)
  })

  it('reads the whole tag over loose words, drawn several times and set word by word', () => {
    const once = [
      run('NORTH', 40, 58, 3),
      run('AND', 51, 58, 3),
      run('FILM', 40, 53.7, 3),
      run('STUDY', 49.2, 53.7, 3),
      centredRun('CENTER', 49, 50.5, 3),
      centredRun('LL75', 49, 45.5, 3),
    ]
    const runs = [
      ...once,
      ...once,
      centredRun('LOBBY', 20, 20, 5),
      centredRun('FEC 1', 80, 20, 3.3),
    ]
    expect(roomNameIn(part, { runs })).toBe('NORTH AND FILM STUDY CENTER LL75')
    expect(roomTags(textPhrases(runs)).map((tag) => tag.text)).toEqual([
      'NORTH AND FILM STUDY CENTER LL75',
    ])
    // A word past the outline still belongs to the name.
    const cut = { outer: square(0, 0, 50), inner: [] }
    const across = [run('BIKE', 38, 30, 3), run('PARKING', 47.2, 30, 3), run('118', 44, 25, 3)]
    expect(roomNameIn(cut, { runs: across })).toBe('BIKE PARKING 118')
  })

  it('gives no name for a note, whatever its lines say alone', () => {
    const cases: [string[], string | null][] = [
      [['REFER TO C6.01 FOR', 'PARKING LOT'], null],
      [['PLATFORM FOR', 'MECHANICAL UNITS'], null],
      [['INSTALL SELF-LEVELING', 'UNDERLAYMENT', '3'], null],
      [['OPEN', 'TO', 'BELOW'], 'OPEN TO BELOW'],
      [['STAIR B6H'], 'STAIR'],
      [['OFFICE', 'H6D4'], 'OFFICE'],
      [['OFFICE', 'A6.05'], 'OFFICE'],
      [['RETAIL 4', '111C'], 'RETAIL 4 111C'],
    ]
    for (const [lines, name] of cases) {
      const runs = lines.map((text, i) => run(text, 30, 60 - i * 4.5, 3))
      expect(roomNameIn(part, { runs }), lines.join(' / ')).toBe(name)
    }
  })
})
