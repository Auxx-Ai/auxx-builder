/** The `pdf.detect-rooms` job. */
import { describe, expect, it } from 'vitest'
import { inProcessJobRunner } from '../../jobs'
import { centredRun, DrawnPage } from '../drawing/test-fixtures'
import { type DetectRoomsJobInput, detectRoomsJob, detectRoomsViewOf } from './detect-rooms'
import { runDetectRooms } from './detect-rooms-client'

/** Two rooms 0..100 and 100..200 with a 10 mm (1 m) opening between them, at 1:100; an elevation beside. */
function input(): DetectRoomsJobInput {
  const drawn = new DrawnPage()
    .line(
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      {},
      true,
    )
    .segment(100, 0, 100, 40)
    .segment(100, 50, 100, 100)
    .line(
      [
        [300, 0],
        [400, 0],
        [400, 60],
        [300, 60],
      ],
      {},
      true,
    )
  return {
    pageId: 'p3',
    page: {
      runs: [],
      linework: drawn.linework(),
      titleBlockMm: null,
      views: [
        { boxMm: { minX: -10, minY: -10, maxX: 210, maxY: 110 }, title: 'LEVEL 1 FLOOR PLAN' },
        { boxMm: { minX: 290, minY: -10, maxX: 410, maxY: 70 }, title: 'NORTH ELEVATION' },
      ],
      scales: { views: [], sheet: 100 },
    },
  }
}

describe('the pdf.detect-rooms job (RM-4)', () => {
  it('reads a view’s kind from its title when the drawing index gave none', () => {
    expect(detectRoomsViewOf({ boxMm: input().page.views[0].boxMm, title: 'KEY PLAN' })).toEqual({
      title: 'KEY PLAN',
      kind: 'plan',
      planType: 'key',
    })
    expect(
      detectRoomsViewOf({ boxMm: input().page.views[0].boxMm, title: 'X', kind: 'section' }),
    ).toMatchObject({ kind: 'section' })
  })

  it('runs on the job runner: rooms of the plan, the elevation skipped, cloneable', async () => {
    const runner = inProcessJobRunner({ handlers: { 'pdf.detect-rooms': detectRoomsJob } })
    const output = await runDetectRooms(input(), runner)
    expect('rooms' in output).toBe(true)
    if (!('rooms' in output)) return
    const [plan, elevation] = output.rooms.views
    expect(plan.skipped).toBeNull()
    expect(plan.rooms).toHaveLength(2)
    for (const room of plan.rooms) expect(room.net.m2).toBeCloseTo(100, 0)
    expect(elevation.skipped).toBe('elevation view')
    expect(structuredClone(output)).toEqual(output)
  })

  it('adds the outputs (RM-5) of the views read for rooms when asked', async () => {
    const runner = inProcessJobRunner({ handlers: { 'pdf.detect-rooms': detectRoomsJob } })
    const output = await runDetectRooms({ ...input(), outputs: { footprint: false } }, runner)
    if (!('rooms' in output)) throw new Error('unreadable')
    expect(output.outputs?.views.map((view) => view.viewIndex)).toEqual([0])
    expect(output.outputs?.views[0].footprint).toBeNull()
    const plain = await runDetectRooms(input(), runner)
    expect('rooms' in plain && plain.outputs).toBeUndefined()
  })

  it('leaves out of the footprint what the rooms pass leaves out (a table beside the plan)', async () => {
    const runner = inProcessJobRunner({ handlers: { 'pdf.detect-rooms': detectRoomsJob } })
    // A 5 m × 5 m room at 1:50 and a closed frame of the same size covered by an indexed table.
    const drawn = new DrawnPage()
      .line(
        [
          [10, 10],
          [110, 10],
          [110, 110],
          [10, 110],
        ],
        { widthMm: 0.5 },
        true,
      )
      .line(
        [
          [150, 10],
          [250, 10],
          [250, 110],
          [150, 110],
        ],
        { widthMm: 0.5 },
        true,
      )
    const output = await runDetectRooms(
      {
        pageId: 'page-1',
        page: {
          linework: drawn.linework(),
          runs: [centredRun('OFFICE', 60, 60, 3)],
          titleBlockMm: null,
          views: [],
          scales: { sheet: 50, views: [] },
          tables: [{ minX: 145, minY: 5, maxX: 255, maxY: 115 }],
        },
        outputs: {},
        options: { gapRealMm: null, maxDoorRealMm: 0 },
      },
      runner,
    )
    if ('unreadable' in output) throw new Error(output.unreadable)
    expect(output.rooms.views[0].rooms).toHaveLength(1)
    const footprint = output.outputs?.views[0].footprint
    expect(footprint?.parts).toHaveLength(1)
    // The room's 25 m² with its walls, not twice that.
    expect(footprint?.areaM2).toBeGreaterThan(24)
    expect(footprint?.areaM2).toBeLessThan(30)
  })

  it('says when the page cannot be read', async () => {
    const runner = inProcessJobRunner({ handlers: { 'pdf.detect-rooms': detectRoomsJob } })
    const page = { ...input().page, linework: null }
    expect(await runDetectRooms({ pageId: 'p3', page }, runner)).toHaveProperty('unreadable')
  })
})
