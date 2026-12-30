import { describe, expect, it } from 'vitest'
import { plainTextFrame, type PdfTextFrameGeometry } from '../../model/markup'
import {
  boxSideFacing,
  boxSideMidpoint,
  branchOfLeader,
  importedLeaderBranch,
  leaderAt,
  leaderBranchFor,
  leaderKnee,
  leaderLines,
  leaderPoints,
  leadersWithBox,
  nearestBoxSide,
  newLeaderBranch,
  withLeaderBranchMoved,
  withLeaderTip,
  withoutLeaderTip,
} from './leaders'
import { PDF_CALLOUT } from './policy'

const box = { center: { x: 0, y: 0 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9)
  expect(a.y).toBeCloseTo(b.y, 9)
}

describe('leaders of text boxes and callouts', () => {
  it('finds side midpoints and the nearest side, turning with the box', () => {
    expect(boxSideMidpoint(box, 'right')).toEqual({ x: 10, y: 0 })
    expect(boxSideMidpoint(box, 'top')).toEqual({ x: 0, y: 5 })
    expect(nearestBoxSide(box, { x: 50, y: 3 })).toBe('right')
    expect(nearestBoxSide(box, { x: 1, y: -30 })).toBe('bottom')
    const turned = { ...box, rotationDeg: 90 }
    close(boxSideMidpoint(turned, 'right'), { x: 0, y: 10 })
    expect(nearestBoxSide(turned, { x: 0, y: 50 })).toBe('right')
    expect(boxSideFacing(turned, { x: -1, y: 0 })).toBe('top')
  })

  it('lands a new knee straight out from the side facing the tip, never past the tip', () => {
    const branch = newLeaderBranch(box, { x: 50, y: 20 })
    expect(branch).toEqual({
      side: 'right',
      knee: { x: 10 + PDF_CALLOUT.kneeLandingMm, y: 0 },
      tips: [{ x: 50, y: 20 }],
    })
    // A tip 2 mm out: the knee 2 mm out.
    close(leaderKnee(box, 'right', { x: 12, y: 30 }), { x: 12, y: 0 })
    // A tip behind the side: landing 0.
    close(leaderKnee(box, 'right', { x: 5, y: 30 }), { x: 10, y: 0 })
  })

  it('turns an old leader into a branch drawn as before', () => {
    expect(branchOfLeader(box, { tip: { x: 50, y: 0 } })).toEqual({
      side: 'right',
      knee: { x: 10, y: 0 },
      tips: [{ x: 50, y: 0 }],
    })
    expect(branchOfLeader(box, { knee: { x: 0, y: 30 }, tip: { x: 50, y: 30 } })).toEqual({
      side: 'top',
      knee: { x: 0, y: 30 },
      tips: [{ x: 50, y: 30 }],
    })
  })

  it('imports a two-point /CL with its knee on the box point only when that lies off the box', () => {
    // On the box's edge: the side's midpoint, so nothing runs along the edge.
    expect(importedLeaderBranch(box, { x: 50, y: 0 }, null, { x: 10, y: 3 }).knee).toEqual({
      x: 10,
      y: 0,
    })
    // Off the box: the knee there.
    expect(importedLeaderBranch(box, { x: 50, y: 0 }, null, { x: 14, y: 3 })).toEqual({
      side: 'right',
      knee: { x: 14, y: 3 },
      tips: [{ x: 50, y: 0 }],
    })
    // Three points: the knee as given.
    expect(
      importedLeaderBranch(box, { x: 50, y: 30 }, { x: 0, y: 30 }, { x: 0, y: 5 }).knee,
    ).toEqual({ x: 0, y: 30 })
  })

  it('draws every tip from its side through the knee, the knee dropped on the side', () => {
    const geometry: PdfTextFrameGeometry = {
      box,
      ...plainTextFrame('x'),
      leaders: [
        {
          side: 'right',
          knee: { x: 16, y: 0 },
          tips: [
            { x: 40, y: 10 },
            { x: 40, y: -10 },
          ],
        },
        { side: 'left', knee: { x: -10, y: 0 }, tips: [{ x: -40, y: 0 }] },
      ],
    }
    expect(leaderLines(geometry)).toEqual([
      {
        side: 'right',
        tipIndex: 0,
        points: [
          { x: 10, y: 0 },
          { x: 16, y: 0 },
          { x: 40, y: 10 },
        ],
      },
      {
        side: 'right',
        tipIndex: 1,
        points: [
          { x: 10, y: 0 },
          { x: 16, y: 0 },
          { x: 40, y: -10 },
        ],
      },
      {
        side: 'left',
        tipIndex: 0,
        points: [
          { x: -10, y: 0 },
          { x: -40, y: 0 },
        ],
      },
    ])
    expect(leaderPoints(geometry)).toHaveLength(7)
  })

  it('carries knees with their side midpoints when the box moves, grows or turns', () => {
    const leaders = [{ side: 'top' as const, knee: { x: 3, y: 11 }, tips: [{ x: 9, y: 40 }] }]
    const moved = leadersWithBox(leaders, box, { ...box, center: { x: 5, y: 5 } })
    expect(moved[0].knee).toEqual({ x: 8, y: 16 })
    const taller = leadersWithBox(leaders, box, { ...box, heightMm: 30 })
    close(taller[0].knee, { x: 3, y: 21 })
    const turned = leadersWithBox(leaders, box, { ...box, rotationDeg: 90 })
    close(turned[0].knee, { x: -11, y: 3 })
    expect(turned[0].tips).toEqual([{ x: 9, y: 40 }])
  })
})

describe('adding, deleting and moving leaders (LDR-2)', () => {
  const geometry = (): PdfTextFrameGeometry => ({
    box,
    ...plainTextFrame('A'),
    leaders: [
      {
        side: 'right',
        knee: { x: 16, y: 0 },
        tips: [
          { x: 30, y: 10 },
          { x: 30, y: -10 },
        ],
      },
    ],
  })

  it('adds a tip to the branch on the nearest side, else a new landed branch', () => {
    expect(leaderBranchFor(geometry(), { x: 40, y: 0 })).toMatchObject({
      index: 0,
      branch: { knee: { x: 16, y: 0 }, tips: [{}, {}, { x: 40, y: 0 }] },
    })
    const added = withLeaderTip(geometry(), { x: 0, y: 40 })
    expect(added.leaders.map((b) => b.side)).toEqual(['right', 'top'])
    expect(added.leaders[1].knee).toEqual(leaderKnee(box, 'top', { x: 0, y: 40 }))
    expect(geometry().leaders).toHaveLength(1)
  })

  it('deletes a tip, and a branch with its last one; null for a leader it does not have', () => {
    const one = withoutLeaderTip(geometry(), { side: 'right', tip: 0 })!
    expect(one.leaders[0].tips).toEqual([{ x: 30, y: -10 }])
    expect(withoutLeaderTip(one, { side: 'right', tip: 0 })!.leaders).toEqual([])
    expect(withoutLeaderTip(geometry(), { side: 'left', tip: 0 })).toBeNull()
    expect(withoutLeaderTip(geometry(), { side: 'right', tip: 5 })).toBeNull()
  })

  it('moves a branch to a free side in place, or merges it keeping the other knee', () => {
    const moved = withLeaderBranchMoved(geometry(), 'right', 'bottom', { x: 0, y: -12 })!
    expect(moved.leaders).toEqual([
      { side: 'bottom', knee: { x: 0, y: -12 }, tips: geometry().leaders[0].tips },
    ])
    const two = withLeaderTip(geometry(), { x: 0, y: 40 })
    const merged = withLeaderBranchMoved(two, 'right', 'top', { x: 3, y: 9 })!
    expect(merged.leaders).toHaveLength(1)
    expect(merged.leaders[0].knee).toEqual(two.leaders[1].knee)
    expect(merged.leaders[0].tips).toHaveLength(3)
    expect(withLeaderBranchMoved(geometry(), 'left', 'top', { x: 0, y: 0 })).toBeNull()
  })

  it('finds the leader under a point within the tolerance', () => {
    // Side midpoint (10, 0) → knee (16, 0) → tips; the shared part is the first tip's.
    expect(leaderAt(geometry(), { x: 13, y: 0.2 }, 0.5)).toEqual({ side: 'right', tip: 0 })
    expect(leaderAt(geometry(), { x: 23, y: -5 }, 0.5)).toEqual({ side: 'right', tip: 1 })
    expect(leaderAt(geometry(), { x: 0, y: 0 }, 0.5)).toBeNull()
  })
})
