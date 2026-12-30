/**
 * The review of Detect rooms and walls: proposals grouped by output, the default checks (RM6),
 * Merge (RM1), accepting in one undo step, and the dialog's remembered choices. The plan is
 * `detect-rooms.test.ts`'s: three rooms off a corridor through swing doors at 1:50, walls of grey
 * poché 150 mm thick.
 */
import { conditionSizes, fixedFieldId } from '../model/measurement-type'
import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { deleteCalibrationsMutation } from '../commands/calibrations'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory } from '../commands/test-fixtures'
import { detectRooms } from '../drawing/detect-rooms'
import { regionPage } from '../drawing/regions'
import { roomOutputs } from '../drawing/room-outputs'
import { centredRun, DrawnPage } from '../drawing/test-fixtures'
import { pdfDocumentErrors } from '../model/validation'
import {
  memoryDetectRoomsMemory,
  restoreDetectRoomsChoices,
  targetsOfChoices,
  lengthInUnits,
} from './detect-rooms-memory'
import {
  applyRoomMerge,
  checkedRoomIds,
  mergeRoomProposals,
  openRoomProposals,
  ROOM_OUTPUT_IDS,
  type RoomOutput,
  type RoomPageResult,
  roomGroups,
  renameRoom,
  roomClicked,
  roomOverlayItems,
  roomProposals,
  roomSections,
  roomsInWords,
  unionRegion,
  withPageProposals,
  withRoomsChecked,
} from './room-review'
import { focusedRoomGroups, focusedRoomOutput } from './room-review-panel'
import { narrowestCut, splitRoomProposal } from './room-split-review'
import { drawnPageScale, planRoomTakeoff, roomTakenOff } from './room-takeoff'

const RATIO = 50
const THIN = { widthMm: 0.18 }

const wall = (page: DrawnPage, x0: number, y0: number, x1: number, y1: number) =>
  page.line(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    { widthMm: 0.5, fill: '#808080' },
    true,
  )

const door = (page: DrawnPage, x: number, y: number) => {
  page.line(
    [
      [x, y],
      [x + 0.9, y],
      [x + 0.9, y + 18],
      [x, y + 18],
    ],
    THIN,
    true,
  )
  page.arc(x, y, 18, 90, -90, { style: THIN })
}

function plan(page: DrawnPage): void {
  wall(page, 50, 50, 302, 53)
  wall(page, 50, 256, 302, 259)
  wall(page, 50, 50, 53, 259)
  wall(page, 299, 50, 302, 259)
  wall(page, 53, 93, 73, 96)
  wall(page, 91, 93, 156, 96)
  wall(page, 174, 93, 239, 96)
  wall(page, 257, 93, 299, 96)
  wall(page, 133, 96, 136, 256)
  wall(page, 216, 96, 219, 256)
  door(page, 73, 96)
  door(page, 156, 96)
  door(page, 239, 96)
}

const NAMES = [
  centredRun('OFFICE', 93, 176, 3),
  centredRun('101', 93, 171, 2.5),
  centredRun('STORAGE', 176, 176, 3),
  centredRun('CONFERENCE', 259, 176, 3),
  centredRun('CORRIDOR', 176, 73, 3),
]

/** The pass and its outputs on page `pageId` (`page-1`: `markupHistory`'s document's). */
function results(pageId = 'page-1'): RoomPageResult[] {
  const page = new DrawnPage()
  plan(page)
  const read = regionPage({
    runs: NAMES,
    linework: page.linework(),
    ratioAt: () => RATIO,
    openings: false,
    views: [],
  })!
  return [
    {
      pageId,
      rooms: detectRooms({ pageId, read }),
      outputs: roomOutputs(read, { pageId }),
    },
  ]
}

const RESULTS = results()

describe('room proposals (RM-4, RM-5)', () => {
  it('proposes every output, grouped by output in the dialog order', () => {
    const proposals = roomProposals(RESULTS, ROOM_OUTPUT_IDS)
    const net = proposals.filter((p) => p.output === 'net')
    expect(net.map((p) => p.subject).sort()).toEqual([
      'CONFERENCE',
      'CORRIDOR',
      'OFFICE 101',
      'STORAGE',
    ])
    expect(net.find((p) => p.subject === 'OFFICE 101')!.quantity).toBeCloseTo(32, 0)
    expect(proposals.filter((p) => p.output === 'gross')).toHaveLength(4)
    // Three 900 mm single doors: one group each of Doors area, Doors centerline and Doors count.
    const count = proposals.filter((p) => p.output === 'doors-count')
    expect(count).toHaveLength(1)
    expect(count[0].quantity).toBe(3)
    expect(count[0].geometry.kind === 'points' && count[0].geometry.points).toHaveLength(3)
    expect(proposals.some((p) => p.output === 'wall-centerline')).toBe(true)
    expect(proposals.some((p) => p.output === 'footprint')).toBe(true)
    const groups = roomGroups(proposals, null, {})
    expect(groups.map((group) => group.output.id)).toEqual([...ROOM_OUTPUT_IDS])
    expect(groups[0].condition).toEqual({ name: 'Net area', existing: false })
    // Ids are stable across runs.
    expect(roomProposals(results(), ROOM_OUTPUT_IDS).map((p) => p.id)).toEqual(
      proposals.map((p) => p.id),
    )
  })

  it('asks only for the outputs chosen', () => {
    const proposals = roomProposals(RESULTS, ['net', 'doors-count'])
    expect(new Set(proposals.map((p) => p.output))).toEqual(new Set(['net', 'doors-count']))
  })

  it('draws one output at a time: the focused group, the others only where selected', () => {
    const proposals = roomProposals(RESULTS, ROOM_OUTPUT_IDS)
    const groups = roomGroups(proposals, null, {})
    const drawn = (focus: RoomOutput | null, selected: string[] = []) =>
      new Set(
        focusedRoomGroups(groups, focus, selected).flatMap((group) =>
          group.proposals.map((p) => p.output),
        ),
      )
    // At first the first group with proposals, Net area.
    expect(focusedRoomOutput(groups, null)).toBe('net')
    expect(drawn(null)).toEqual(new Set(['net']))
    const door = proposals.find((p) => p.output === 'doors-count')!
    expect(drawn('wall-centerline', [door.id])).toEqual(new Set(['wall-centerline', 'doors-count']))
  })

  it('checks high and medium proposals by default, never low (RM6)', () => {
    const proposals = roomProposals(RESULTS, ['net']).map((p, i) =>
      i === 0 ? { ...p, level: 'low' as const } : p,
    )
    const checked = checkedRoomIds(null, proposals)
    expect(checked.has(proposals[0].id)).toBe(false)
    expect(checked.size).toBe(proposals.length - 1)
  })

  it('draws what is added tinted, the rest dashed, and the selected room with its doors', () => {
    const proposals = roomProposals(RESULTS, ['net', 'wall-centerline'])
    const office = proposals.find((p) => p.subject === 'OFFICE 101')!
    const storage = proposals.find((p) => p.subject === 'STORAGE')!
    const checked = withRoomsChecked(
      checkedRoomIds(null, proposals),
      proposals,
      [storage.id],
      false,
    )
    const items = roomOverlayItems(roomGroups(proposals, null, {}), [office.id], checked).get(
      'page-1',
    )!
    const room = items.find((item) => item.id === office.id)!
    expect(room.kind).toBe('room')
    expect(room.tint).toBe('#1c7ed6')
    expect(items.some((item) => item.id === `selected:${office.id}`)).toBe(true)
    expect(items.some((item) => item.kind === 'room-line')).toBe(true)
    expect(items.some((item) => item.id === `doors:${office.id}`)).toBe(true)
    expect(items.some((item) => item.id === `doors:${storage.id}`)).toBe(false)
    expect(room.rejected).toBe(false)
    const out = items.find((item) => item.id === storage.id)!
    expect(out.rejected).toBe(true)
    expect(out.tint).not.toBe(room.tint)
  })

  it('takes a clicked room in and out, its net and gross together; Shift only selects', () => {
    const proposals = roomProposals(RESULTS, ['net', 'gross'])
    const office = proposals.filter((p) => p.subject === 'OFFICE 101')
    const state = { proposals, decisions: {}, checked: null, selected: [] as string[] }
    const out = roomClicked(state, office[0].id, false, null)
    expect(out.selected).toEqual([office[0].id])
    for (const p of office) expect(out.checked!.has(p.id), p.output).toBe(false)
    expect(out.checked!.size).toBe(proposals.length - office.length)
    const back = roomClicked({ ...state, checked: out.checked! }, office[0].id, false, null)
    expect(back.checked!.size).toBe(proposals.length)
    const added = roomClicked({ ...state, selected: [office[0].id] }, proposals[1].id, true, null)
    expect(added.checked).toBeUndefined()
    expect(added.selected).toHaveLength(2)
  })

  it('lists rooms to check first and unnamed ones last, and counts what is added in words', () => {
    const proposals = roomProposals(RESULTS, ['net', 'doors-count']).map((p) =>
      p.subject === 'STORAGE'
        ? { ...p, level: 'low' as const }
        : p.subject === 'CORRIDOR'
          ? { ...p, subject: null }
          : p,
    )
    const [rooms, doors] = roomGroups(proposals, null, {}, ['net', 'doors-count'])
    expect(roomSections(rooms).map((s) => [s.id, s.proposals.length])).toEqual([
      ['check', 1],
      ['named', 2],
      ['unnamed', 1],
    ])
    expect(roomSections(doors)).toHaveLength(1)
    // The door groups' doors, not the groups.
    expect(roomsInWords(proposals)).toMatch(/^4 .* 3 /)
  })

  it('keeps a name typed in the review when the page is read again', () => {
    const page = roomProposals(RESULTS, ['net', 'gross'])
    const storage = page.find((p) => p.subject === 'STORAGE')!
    const named = renameRoom(page, storage.id, '  Tenant   storage ')
    const again = withPageProposals({ proposals: named, checked: null }, 'page-1', page, ['page-1'])
    const rooms = again.proposals.filter((p) => p.roomIds![0] === storage.roomIds![0])
    expect(rooms).toHaveLength(2)
    for (const room of rooms) {
      expect(room.subject).toBe('Tenant storage')
      expect(room.text.startsWith('Tenant storage · ')).toBe(true)
    }
  })
})

describe('merging rooms (RM1)', () => {
  it('merges the office into the corridor through its door, Net and Gross together', () => {
    const proposals = roomProposals(RESULTS, ['net', 'gross'])
    const net = proposals.filter((p) => p.output === 'net')
    const office = net.find((p) => p.subject === 'OFFICE 101')!
    const corridor = net.find((p) => p.subject === 'CORRIDOR')!
    const merge = mergeRoomProposals(proposals, [office.id, corridor.id])
    if ('refusal' in merge) throw new Error(merge.refusal)
    expect(merge.merged.map((p) => p.output)).toEqual(['net', 'gross'])
    expect(merge.replaced).toHaveLength(4)
    const mergedNet = merge.merged[0]
    expect(mergedNet.quantity).toBeCloseTo(office.quantity + corridor.quantity, 0)
    expect(mergedNet.geometry.kind === 'areas' && mergedNet.geometry.regions).toHaveLength(1)
    expect(mergedNet.subject).toBe('OFFICE 101')
    expect(mergedNet.text).toContain('OFFICE 101 + CORRIDOR')
    const next = applyRoomMerge(proposals, merge)
    expect(next).toHaveLength(proposals.length - 2)
    expect(next.filter((p) => p.mergedFrom)).toHaveLength(2)
  })

  it('refuses one room, and rooms that do not touch', () => {
    const net = roomProposals(RESULTS, ['net'])
    const office = net.find((p) => p.subject === 'OFFICE 101')!
    const conference = net.find((p) => p.subject === 'CONFERENCE')!
    expect(mergeRoomProposals(net, [office.id])).toEqual({
      refusal: 'Select two or more rooms to merge.',
    })
    // Office and conference room are two rooms apart (the storage room between them).
    expect('refusal' in mergeRoomProposals(net, [office.id, conference.id])).toBe(true)
  })
})

describe('splitting a room (RD-6)', () => {
  /** Two halves 20 × 20 mm joined by a neck 4 mm wide and 4 long; a nook 1 × 1 off the first. */
  const dumbbell = [
    [0, 0],
    [20, 0],
    [20, 8],
    [24, 8],
    [24, 0],
    [44, 0],
    [44, 20],
    [24, 20],
    [24, 12],
    [20, 12],
    [20, 20],
    [10, 20],
    [10, 21],
    [9, 21],
    [9, 20],
    [0, 20],
  ].map(([x, y]) => ({ x, y }))

  it('cuts at the neck between the halves, not at a nook, and never through a column', () => {
    const cut = narrowestCut({ outer: dumbbell, holes: [] }, 200)!
    expect(Math.hypot(cut.a.x - cut.b.x, cut.a.y - cut.b.y)).toBeCloseTo(4, 6)
    expect((cut.a.x + cut.b.x) / 2).toBeGreaterThanOrEqual(20)
    expect((cut.a.x + cut.b.x) / 2).toBeLessThanOrEqual(24)
    const square = dumbbell.slice(0, 1).concat({ x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 })
    expect(narrowestCut({ outer: square, holes: [] }, 200)).toBeNull()
  })

  it('splits a merged room back in two, net and gross, named by their tags, kept on a re-read', () => {
    const page = roomProposals(RESULTS, ['net', 'gross'])
    const net = page.filter((p) => p.output === 'net')
    const office = net.find((p) => p.subject === 'OFFICE 101')!
    const joined = page.map((p) =>
      p.roomIds![0] === office.roomIds![0]
        ? {
            ...p,
            geometry: { kind: 'areas' as const, regions: [{ outer: dumbbell, holes: [] }] },
            ratio: 200,
            tags: [
              { x: 5, y: 10, text: 'OFFICE 101' },
              { x: 35, y: 10, text: 'LOUNGE 102' },
            ],
            nameAt: { x: 5, y: 10 },
          }
        : p,
    )
    const split = splitRoomProposal(joined, office.id)
    if ('refusal' in split) throw new Error(split.refusal)
    expect(split.replaced).toHaveLength(2)
    expect(split.proposals).toHaveLength(joined.length + 2)
    const made = split.proposals.filter((p) => split.parts.includes(p.id))
    expect(new Set(made.map((p) => p.id)).size).toBe(4)
    for (const output of ['net', 'gross']) {
      const parts = made.filter((p) => p.output === output)
      expect(parts.map((p) => p.subject).sort(), output).toEqual(['LOUNGE 102', 'OFFICE 101'])
      // 200 mm² a half at 1:200 is 16 m², the neck and the nook besides.
      for (const part of parts) expect(part.quantity, output).toBeCloseTo(16, -1)
    }
    // Net and gross of a part are one room.
    const lounge = made.filter((p) => p.subject === 'LOUNGE 102')
    expect(lounge[0].roomIds).toEqual(lounge[1].roomIds)
    const again = withPageProposals(
      { proposals: split.proposals, checked: null },
      'page-1',
      joined,
      ['page-1'],
    )
    expect(again.proposals.map((p) => p.id).sort()).toEqual(split.proposals.map((p) => p.id).sort())
    // One part merged with another room: both edits stay on a re-read, and no area is lost.
    const corridor = split.proposals.find((p) => p.subject === 'CORRIDOR' && p.output === 'net')!
    const part = made.find((p) => p.output === 'net' && p.subject === 'OFFICE 101')!
    const beside = split.proposals.map((p) =>
      p.id === corridor.id && p.geometry.kind === 'areas' ? { ...p, geometry: part.geometry } : p,
    )
    const chained = mergeRoomProposals(
      beside.filter((p) => p.output === 'net'),
      [part.id, corridor.id],
    )
    if ('refusal' in chained) throw new Error(chained.refusal)
    const state = { proposals: applyRoomMerge(beside, chained), checked: null }
    const ids = (list: readonly { id: string }[]) => list.map((p) => p.id).sort()
    const reread = withPageProposals(state, 'page-1', joined, ['page-1'])
    expect(ids(reread.proposals)).toEqual(ids(state.proposals))
    // Without the corridor both are given up together: the room is back whole.
    const less = joined.filter((p) => !(p.id === corridor.id))
    expect(ids(withPageProposals(state, 'page-1', less, ['page-1']).proposals)).toEqual(
      ids([
        ...less.filter((p) => p.output !== 'gross' || p.roomIds![0] !== office.roomIds![0]),
        ...made.filter((p) => p.output === 'gross'),
      ]),
    )
    // And Merge takes it back.
    const merge = mergeRoomProposals(split.proposals, [lounge[0].id, made[0].id, made[1].id])
    expect('refusal' in merge).toBe(false)
  })
})

describe('the review while pages arrive', () => {
  const outputs = ['net', 'gross', 'doors-count'] as const
  const page1 = roomProposals(RESULTS, [...outputs])
  const page2 = roomProposals(results('page-2'), [...outputs])
  const pageIds = ['page-1', 'page-2']

  it('keeps a merge, a rejection and the checks made on page 1 when page 2 arrives', () => {
    let state = withPageProposals({ proposals: [], checked: null }, 'page-1', page1, pageIds)
    const net = state.proposals.filter((p) => p.output === 'net')
    const office = net.find((p) => p.subject === 'OFFICE 101')!
    const corridor = net.find((p) => p.subject === 'CORRIDOR')!
    const merge = mergeRoomProposals(state.proposals, [office.id, corridor.id])
    if ('refusal' in merge) throw new Error(merge.refusal)
    const storage = net.find((p) => p.subject === 'STORAGE')!
    state = {
      proposals: applyRoomMerge(state.proposals, merge),
      // The user unchecked the storage room.
      checked: new Set(
        [...checkedRoomIds(null, applyRoomMerge(state.proposals, merge))].filter(
          (id) => id !== storage.id,
        ),
      ),
    }
    const next = withPageProposals(state, 'page-2', page2, pageIds)
    const merged = next.proposals.filter((p) => p.mergedFrom)
    expect(merged.map((p) => p.id)).toEqual(merge.merged.map((p) => p.id))
    expect(next.proposals.some((p) => p.id === office.id)).toBe(false)
    expect(next.proposals).toHaveLength(state.proposals.length + page2.length)
    // Output order, then page order.
    expect(next.proposals.map((p) => p.output)).toEqual(
      [...next.proposals]
        .map((p) => p.output)
        .sort((a, b) => ROOM_OUTPUT_IDS.indexOf(a) - ROOM_OUTPUT_IDS.indexOf(b)),
    )
    // Page 2's proposals checked by default; the storage room stays unchecked.
    expect(next.checked!.has(storage.id)).toBe(false)
    expect(page2.filter((p) => p.level !== 'low').every((p) => next.checked!.has(p.id))).toBe(true)
    // Detect again: page 1 arrives again with the same ids; the merge and the check stay.
    const again = withPageProposals(next, 'page-1', page1, pageIds)
    expect(again.proposals.map((p) => p.id)).toEqual(next.proposals.map((p) => p.id))
    expect(again.checked).toEqual(next.checked)
    // A page read again without one of the merged rooms gives the merge up.
    const without = withPageProposals(
      next,
      'page-1',
      page1.filter((p) => !p.roomIds?.includes(corridor.roomIds![0])),
      pageIds,
    )
    expect(without.proposals.some((p) => p.mergedFrom)).toBe(false)
    expect(without.proposals.some((p) => p.id === office.id)).toBe(true)
  })
})

describe('accepting rooms', () => {
  const options = { author: 'Tester', now: '2026-10-22T12:00:00.000Z' }

  it('writes Areas with room names and a Count at the doors in one undo step, conditions made', () => {
    const history = markupHistory()
    const proposals = roomProposals(RESULTS, ['net', 'doors-count'])
    const plan = planRoomTakeoff(history.document, proposals, {}, options)
    expect(plan.report.skipped).toEqual([])
    expect(plan.report.conditions.map((c) => [c.name, c.created])).toEqual([
      ['Net area', true],
      ['Doors count', true],
    ])
    expect(runPdfCommand(history, plan.mutate!).status).toBe('committed')
    const document = history.document
    expect(pdfDocumentErrors(document)).toEqual([])
    const areas = document.records.markups.filter((m) => m.kind === 'measure-area')
    expect(areas.map((m) => m.subject).sort()).toEqual([
      'CONFERENCE',
      'CORRIDOR',
      'OFFICE 101',
      'STORAGE',
    ])
    const counts = document.records.markups.filter((m) => m.kind === 'measure-count')
    expect(counts).toHaveLength(1)
    expect((counts[0].geometry as { points: unknown[] }).points).toHaveLength(3)
    // One step: undo takes every markup and both conditions away.
    history.undo()
    expect(history.document.records.markups).toHaveLength(0)
    expect(history.document.records.measurementTypes.some((type) => type.name === 'Net area')).toBe(
      false,
    )
  })

  it('sets the scale written on the drawing with the rooms, never over one the page has', () => {
    const net = roomProposals(RESULTS, ['net'])
    const drawnScales = { 'page-1': `1:${RATIO}` }
    const bare = markupHistory()
    bare.document.records.calibrations
      .map((item) => item.id)
      .forEach((id) => runPdfCommand(bare, deleteCalibrationsMutation([id])))
    const plan = planRoomTakeoff(bare.document, net, {}, { ...options, drawnScales })
    expect(plan.report.notes).toEqual([])
    runPdfCommand(bare, plan.mutate!)
    expect(bare.document.records.calibrations.map((item) => item.ratio)).toEqual([RATIO])
    expect(drawnPageScale(bare.document, net, 'page-1', '1:100')).toBeNull()
    // One step with the rooms.
    bare.undo()
    expect(bare.document.records.calibrations).toHaveLength(0)
    // Measured at another scale than the one written: not set.
    expect(drawnPageScale(bare.document, net, 'page-1', '1:100')).toBeNull()
  })

  it('writes Doors area as a Linear per opening with the door height (width × height)', () => {
    const history = markupHistory()
    const [doors] = roomProposals(RESULTS, ['doors-area'])
    expect(doors.geometry.kind).toBe('lines')
    expect(doors.heightMm).toBe(2134)
    const width = RESULTS[0].outputs!.views[0].doors[0].widthRealMm
    expect(doors.quantity).toBeCloseTo((3 * width * 2134) / 1e6, 3)
    const plan = planRoomTakeoff(history.document, [doors], {}, options)
    runPdfCommand(history, plan.mutate!)
    const type = history.document.records.measurementTypes.find((t) => t.name === 'Doors area')!
    expect(type.kind).toBe('measure-polylength')
    expect(conditionSizes(type).heightMm).toBe(2134)
    const lines = history.document.records.markups.filter(
      (m) => (m as { typeId?: string }).typeId === type.id,
    )
    expect(lines).toHaveLength(3)
    // An existing Linear condition without a Height: each opening carries its own.
    history.undo()
    let plain = ''
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-polylength', name: 'Openings', folderId: null },
        { onAdded: (id) => (plain = id) },
      ),
    )
    const own = planRoomTakeoff(
      history.document,
      [doors],
      { 'doors-area': { conditionId: plain } },
      options,
    )
    runPdfCommand(history, own.mutate!)
    const written = history.document.records.markups.filter(
      (m) => (m as { typeId?: string }).typeId === plain,
    )
    expect(written).toHaveLength(3)
    // Its Height by hand is its value of the Height field (takeoff-fields.md F5 level 2).
    const heightId = fixedFieldId(history.document.records.fields, 'heightMm')!
    for (const markup of written)
      expect((markup as { fields?: Record<string, unknown> }).fields?.[heightId]).toBe(2134)
  })

  it('names each proposal in the list column, on the layer and folder asked', () => {
    const history = markupHistory()
    const net = roomProposals(RESULTS, ['net'])
    const plan = planRoomTakeoff(
      history.document,
      net.slice(0, 1),
      {},
      {
        ...options,
        layer: 'Rooms and walls',
        folder: 'Detected rooms',
      },
    )
    runPdfCommand(history, plan.mutate!)
    const document = history.document
    expect(pdfDocumentErrors(document)).toEqual([])
    expect(roomTakenOff(document).get(net[0].id)).toEqual(plan.report.created[0].markupIds)
    const layer = document.layers.find((l) => l.name === 'Rooms and walls')!
    expect(document.records.markups.every((m) => m.layerId === layer.id)).toBe(true)
    const folder = document.records.takeoffFolders.find((f) => f.name === 'Detected rooms')!
    expect(document.records.measurementTypes.find((t) => t.name === 'Net area')?.folderId).toBe(
      folder.id,
    )
  })

  it('writes to an existing condition of the right kind and refuses a lost one', () => {
    const history = markupHistory()
    let conditionId = ''
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-area', name: 'Finish floor', folderId: null },
        { onAdded: (id) => (conditionId = id) },
      ),
    )
    const net = roomProposals(RESULTS, ['net'])
    const plan = planRoomTakeoff(history.document, net, { net: { conditionId } }, options)
    expect(plan.report.conditions).toEqual([
      { output: 'net', id: conditionId, name: 'Finish floor', created: false },
    ])
    runPdfCommand(history, plan.mutate!)
    expect(
      history.document.records.markups.every(
        (m) => (m as { typeId?: string }).typeId === conditionId,
      ),
    ).toBe(true)
    // Written once: the same proposals again are already taken off.
    const again = planRoomTakeoff(history.document, net, { net: { conditionId } }, options)
    expect(again.mutate).toBeNull()
    expect(again.report.already).toHaveLength(net.length)
    history.undo()
    const lost = planRoomTakeoff(history.document, net, { net: { conditionId: 'gone' } }, options)
    expect(lost.mutate).toBeNull()
    expect(lost.report.skipped[0].reason).toMatch(/not in the PDF/)
  })

  it('replaces an earlier takeoff of a room by the merged room that holds it, in one step', () => {
    const history = markupHistory()
    const net = roomProposals(RESULTS, ['net'])
    const office = net.find((p) => p.subject === 'OFFICE 101')!
    const corridor = net.find((p) => p.subject === 'CORRIDOR')!
    const conference = net.find((p) => p.subject === 'CONFERENCE')!
    const first = planRoomTakeoff(history.document, [office], {}, options)
    runPdfCommand(history, first.mutate!)
    const officeArea = first.report.created[0].markupIds
    const merge = mergeRoomProposals(net, [office.id, corridor.id])
    if ('refusal' in merge) throw new Error(merge.refusal)
    const next = planRoomTakeoff(history.document, merge.merged, {}, options)
    expect(next.report.created).toHaveLength(1)
    expect(next.report.replaced).toEqual([
      { proposalId: office.id, by: merge.merged[0].id, output: 'net', markupIds: officeArea },
    ])
    expect(runPdfCommand(history, next.mutate!).status).toBe('committed')
    const areas = history.document.records.markups.filter((m) => m.kind === 'measure-area')
    expect(areas.map((m) => m.id)).toEqual(next.report.created[0].markupIds)
    // The cell lists every room merged.
    expect([...roomTakenOff(history.document).keys()]).toEqual([merge.merged[0].id])
    expect(merge.merged[0].id).toContain(office.roomIds![0])
    expect(merge.merged[0].id).toContain(corridor.roomIds![0])
    // A room of the merge again: already taken off (the merge's markups).
    const single = planRoomTakeoff(history.document, [corridor], {}, options)
    expect(single.mutate).toBeNull()
    expect(single.report.already[0].markupIds).toEqual(next.report.created[0].markupIds)
    // One Undo brings the office's own Area back.
    history.undo()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(officeArea)
    // Two earlier rooms, both inside the merge: both replaced.
    runPdfCommand(history, planRoomTakeoff(history.document, [corridor], {}, options).mutate!)
    const both = planRoomTakeoff(history.document, merge.merged, {}, options)
    expect(both.report.replaced.map((r) => r.proposalId).sort()).toEqual(
      [office.id, corridor.id].sort(),
    )
    runPdfCommand(history, both.mutate!)
    expect(history.document.records.markups).toHaveLength(1)
    // Sharing only some rooms with the merge: refused with its reason.
    const storage = net.find((p) => p.subject === 'STORAGE')!
    const other = mergeRoomProposals(net, [corridor.id, storage.id, conference.id])
    if ('refusal' in other) throw new Error(other.refusal)
    const partial = planRoomTakeoff(history.document, other.merged, {}, options)
    expect(partial.mutate).toBeNull()
    expect(partial.report.skipped[0].reason).toMatch(/taken off already in “OFFICE 101”/)
  })

  it('takes accepted proposals out of the open list until the accept is undone', () => {
    const history = markupHistory()
    const net = roomProposals(RESULTS, ['net'])
    const plan = planRoomTakeoff(history.document, net.slice(0, 1), {}, options)
    runPdfCommand(history, plan.mutate!)
    const decisions = { [net[0].id]: { accepted: plan.report.created[0].markupIds } }
    expect(openRoomProposals(net, decisions, history.document)).toHaveLength(net.length - 1)
    history.undo()
    expect(openRoomProposals(net, decisions, history.document)).toHaveLength(net.length)
    expect(openRoomProposals(net, { [net[1].id]: 'rejected' }, history.document)).toHaveLength(
      net.length - 1,
    )
  })
})

describe('the dialog’s remembered choices', () => {
  it('restores valid fields only, and finds remembered conditions by name and kind', () => {
    const restored = restoreDetectRoomsChoices({
      version: 2,
      outputs: ['net', 'bogus', 'doors-count'],
      gapRealMm: -3,
      maxDoorRealMm: 1500,
      conditions: { net: { name: 'Finish floor', existing: true }, gross: { name: 7 } },
    })
    expect(restored.outputs).toEqual(['net', 'doors-count'])
    expect(restored.gapRealMm).toBe(1200)
    expect(restored.maxDoorRealMm).toBe(1500)
    expect(restored.conditions).toEqual({ net: { name: 'Finish floor', existing: true } })
    // Net area and Doors count by default; a version 1 value keeps its lengths, not its outputs.
    expect(restoreDetectRoomsChoices({ version: 3, outputs: [] }).outputs).toEqual([
      'net',
      'doors-count',
    ])
    const old = restoreDetectRoomsChoices({
      version: 1,
      outputs: [...ROOM_OUTPUT_IDS],
      maxDoorRealMm: 1500,
    })
    expect(old.outputs).toEqual(['net', 'doors-count'])
    expect(old.maxDoorRealMm).toBe(1500)
    const history = markupHistory()
    let id = ''
    runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-area', name: 'Finish floor', folderId: null },
        { onAdded: (added) => (id = added) },
      ),
    )
    const targets = targetsOfChoices(history.document, restored)
    expect(targets.net).toEqual({ conditionId: id })
    expect(targets.gross).toEqual({ newName: 'Gross area' })
    const memory = memoryDetectRoomsMemory()
    memory.write(restored)
    expect(memory.read()).toEqual(restored)
  })
})

describe('unionRegion (Merge, RM1)', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]
  const area = (ring: readonly { x: number; y: number }[]) =>
    Math.abs(
      ring.reduce(
        (s, p, i) => s + p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y,
        0,
      ),
    ) / 2

  it('joins rooms sharing part of an edge into one outline', () => {
    const region = unionRegion(
      [
        { outer: rect(0, 0, 10, 10), holes: [] },
        { outer: rect(10, 3, 20, 7).reverse(), holes: [] },
      ],
      0.5,
    )!
    expect(area(region.outer)).toBeCloseTo(140, 6)
    expect(region.outer).toHaveLength(8)
  })

  it('keeps a hole as a hole, and bridges a hairline gap', () => {
    const holed = unionRegion(
      [
        { outer: rect(0, 0, 10, 10), holes: [rect(2, 2, 4, 4)] },
        { outer: rect(10, 0, 20, 10), holes: [] },
      ],
      0.5,
    )!
    expect(holed.holes).toHaveLength(1)
    const bridged = unionRegion(
      [
        { outer: rect(0, 0, 10, 10), holes: [] },
        { outer: rect(10.2, 0, 20, 10), holes: [] },
      ],
      0.5,
    )!
    expect(area(bridged.outer)).toBeCloseTo(200, 1)
  })

  it('refuses rooms apart', () => {
    expect(
      unionRegion(
        [
          { outer: rect(0, 0, 10, 10), holes: [] },
          { outer: rect(15, 0, 25, 10), holes: [] },
        ],
        0.5,
      ),
    ).toBeNull()
  })
})

describe('the dialog’s default lengths', () => {
  it('shows 4\'-0" and 6\'-0" in imperial documents and 1200 and 1800 mm in metric ones', () => {
    expect(lengthInUnits(1200, 'gap', true)).toBeCloseTo(1219.2, 6)
    expect(lengthInUnits(1800, 'split', true)).toBeCloseTo(1828.8, 6)
    expect(lengthInUnits(1219.2, 'gap', false)).toBe(1200)
    expect(lengthInUnits(1828.8, 'split', false)).toBe(1800)
    // A length the user typed stays.
    expect(lengthInUnits(900, 'gap', true)).toBe(900)
  })
})
