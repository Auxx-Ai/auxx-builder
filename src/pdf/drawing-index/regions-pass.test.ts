/**
 * The regions pass with the page's tables and the project's slab schedules (RY9, RY10): slab type
 * tags (ST1, MAT 1) take their schedule row's thickness, same sheet first, then the project's.
 */
import { describe, expect, it } from 'vitest'
import { DrawnPage, run } from '../drawing/test-fixtures'
import {
  type IndexedRegionCallout,
  regionsEntryOf,
  resolveTypeTags,
  slabTypeTags,
} from './regions-pass'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

const SLABS = {
  title: 'SLAB SCHEDULE',
  rows: [
    ['TYPE', 'THICKNESS', 'REINFORCING'],
    ['ST1', '6"', '#4 @ 12" E.W.'],
    ['MAT 1', `3'-0"`, '#8 @ 12" T&B'],
    ['SOG 2', '5"', 'WWF'],
  ],
  boxMm: box(300, 300, 400, 340),
}

describe('slab type tags (RY9)', () => {
  it("reads the slab schedules' keys with their thicknesses, folded", () => {
    const tags = slabTypeTags([{ ...SLABS, pageId: 'p0' }], () => 'S-001')
    expect([...tags.keys()]).toEqual(['ST1', 'MAT1', 'SOG2'])
    expect(tags.get('MAT1')).toEqual({
      tag: 'MAT 1',
      thicknessMm: 914.4,
      title: 'SLAB SCHEDULE',
      row: 2,
      pageId: 'p0',
      sheet: 'S-001',
    })
    // Another schedule kind gives none.
    expect(
      slabTypeTags([
        {
          title: 'WALL SCHEDULE',
          rows: [
            ['MARK', 'THICKNESS'],
            ['ST1', '8"'],
          ],
          boxMm: SLABS.boxMm,
        },
      ]).size,
    ).toBe(0)
  })

  it("resolves a page's open type tags from the project, its own sheet first", () => {
    const region = (pageId: string, tag: string): IndexedRegionCallout & { pageId: string } => ({
      id: `region:${pageId}:${tag}`,
      pageId,
      text: tag,
      role: 'slab',
      thicknessMm: null,
      boxMm: box(10, 10, 20, 14),
      dot: null,
      leader: [],
      arrows: [],
      candidates: [],
      confidence: 0.6,
      typeTag: { tag },
    })
    const other = {
      title: 'SLAB SCHEDULE',
      rows: [
        ['TYPE', 'THICKNESS'],
        ['ST1', '8"'],
      ],
      boxMm: SLABS.boxMm,
      pageId: 'p1',
    }
    const [own, project, none, plain] = resolveTypeTags(
      [
        region('p1', 'ST1'),
        region('p2', 'ST 1'),
        region('p2', 'ST9'),
        { ...region('p2', 'x'), typeTag: undefined, text: '12" SLAB', thicknessMm: 304.8 },
      ],
      [{ ...SLABS, pageId: 'p0' }, other],
    )
    // Same sheet first: p1's own schedule says 8".
    expect(own).toMatchObject({
      thicknessMm: 203.2,
      typeTag: { tag: 'ST1', schedule: { row: 1, pageId: 'p1' } },
    })
    expect(project).toMatchObject({ thicknessMm: 152.4, typeTag: { schedule: { pageId: 'p0' } } })
    expect(project.confidence).toBeLessThanOrEqual(0.75)
    expect(none).toMatchObject({ thicknessMm: null, typeTag: { tag: 'ST9' } })
    expect(plain.thicknessMm).toBe(304.8)
  })
})

describe('the regions entry with the page tables (RY9, RY10)', () => {
  it("leaves out callouts in the page's tables and reads its slab schedule's keys", () => {
    const drawn = new DrawnPage().line(
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      {},
      true,
    )
    const runs = [
      // A wall schedule's cell that reads as a slab callout, and a type tag in the room.
      run('12" CONC SLAB', 310, 320),
      run('ST1', 90, 50),
      // The slab schedule's own key is no callout either.
      run('ST1', 302, 330),
    ]
    const linework = drawn.linework()
    const without = regionsEntryOf(linework, runs, 0, null)
    expect(without.callouts.map((c) => [c.text, c.thicknessMm])).toEqual([
      ['12" CONC SLAB', 304.8],
      ['ST1', null],
      ['ST1', null],
    ])
    const entry = regionsEntryOf(linework, runs, 0, null, { tables: [SLABS] })
    expect(entry.callouts.map((c) => [c.text, c.thicknessMm])).toEqual([['ST1', 152.4]])
    expect(entry.callouts[0].typeTag).toMatchObject({ tag: 'ST1', schedule: { row: 1 } })
  })
})
