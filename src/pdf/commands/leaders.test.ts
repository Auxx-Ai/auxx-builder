import { describe, expect, it } from 'vitest'
import { PDF_CALLOUT } from '../markups/geometry/policy'
import type { PdfMarkup, PdfTextFrameGeometry } from '../model/markup'
import type { PdfHistory } from './history'
import {
  addPdfLeader,
  deletePdfLeader,
  LEADER_GONE_MESSAGE,
  LEADER_KIND_MESSAGE,
  movePdfLeaderBranch,
} from './leaders'
import { LOCKED_MARKUP_MESSAGE } from './markups'
import { markupHistory, T1, testId, testLine, testTextBox } from './test-fixtures'

const at = { now: T1, newId: testId }

const frame = (history: PdfHistory, id = 'box') =>
  history.document.records.markups.find((m) => m.id === id)!.geometry as PdfTextFrameGeometry

/** A text box at (60, 200), 40 × 20 mm, with a right leader of two tips (shared knee). */
function boxWithLeaders(kind: 'text-box' | 'callout' = 'callout'): PdfMarkup {
  const markup = { ...testTextBox('box'), kind } as PdfMarkup
  ;(markup.geometry as PdfTextFrameGeometry).leaders = [
    {
      side: 'right',
      knee: { x: 86, y: 200 },
      tips: [
        { x: 120, y: 220 },
        { x: 120, y: 180 },
      ],
    },
  ]
  return markup
}

function expectRefused(history: PdfHistory, run: () => unknown, message: string) {
  const before = structuredClone(history.document)
  const result = run() as { status: string; errors?: readonly string[] }
  expect(result.status).toBe('rejected')
  expect(JSON.stringify(result)).toContain(message)
  expect(history.document).toEqual(before)
  expect(history.canUndo).toBe(false)
}

describe('Add Leader (L6)', () => {
  it('starts a branch with a landed knee on a text box, one undo step', () => {
    const history = markupHistory([testTextBox('box')])
    expect(addPdfLeader(history, 'box', { x: 60, y: 150 }, at).status).toBe('committed')
    expect(frame(history).leaders).toEqual([
      {
        side: 'bottom',
        knee: { x: 60, y: 190 - PDF_CALLOUT.kneeLandingMm },
        tips: [{ x: 60, y: 150 }],
      },
    ])
    expect(history.document.records.markups[0].kind).toBe('text-box')
    history.undo()
    expect(frame(history).leaders).toEqual([])
  })

  it('joins the branch on the nearest side, keeping its knee', () => {
    const history = markupHistory([boxWithLeaders()])
    expect(addPdfLeader(history, 'box', { x: 130, y: 200 }, at).status).toBe('committed')
    expect(frame(history).leaders).toHaveLength(1)
    expect(frame(history).leaders[0].knee).toEqual({ x: 86, y: 200 })
    expect(frame(history).leaders[0].tips.at(-1)).toEqual({ x: 130, y: 200 })
  })

  it('refuses a locked markup and another kind', () => {
    const locked = { ...boxWithLeaders(), locked: true } as PdfMarkup
    const history = markupHistory([locked])
    expectRefused(
      history,
      () => addPdfLeader(history, 'box', { x: 0, y: 0 }, at),
      LOCKED_MARKUP_MESSAGE,
    )
    const lines = markupHistory([testLine('box')])
    expectRefused(lines, () => addPdfLeader(lines, 'box', { x: 0, y: 0 }, at), LEADER_KIND_MESSAGE)
  })
})

describe('Delete Leader (L7)', () => {
  it('deletes one tip and keeps the shared knee', () => {
    const history = markupHistory([boxWithLeaders()])
    expect(deletePdfLeader(history, 'box', { side: 'right', tip: 0 }, at).status).toBe('committed')
    expect(frame(history).leaders).toEqual([
      { side: 'right', knee: { x: 86, y: 200 }, tips: [{ x: 120, y: 180 }] },
    ])
  })

  it('removes the branch with its last tip; the callout stays a callout', () => {
    const history = markupHistory([boxWithLeaders()])
    deletePdfLeader(history, 'box', { side: 'right', tip: 1 }, at)
    expect(deletePdfLeader(history, 'box', { side: 'right', tip: 0 }, at).status).toBe('committed')
    expect(frame(history).leaders).toEqual([])
    expect(history.document.records.markups[0].kind).toBe('callout')
    history.undo()
    expect(frame(history).leaders[0].tips).toHaveLength(1)
  })

  it('refuses a leader that is gone and a locked markup', () => {
    const history = markupHistory([boxWithLeaders()])
    expectRefused(
      history,
      () => deletePdfLeader(history, 'box', { side: 'left', tip: 0 }, at),
      LEADER_GONE_MESSAGE,
    )
    expectRefused(
      history,
      () => deletePdfLeader(history, 'box', { side: 'right', tip: 2 }, at),
      LEADER_GONE_MESSAGE,
    )
    const locked = markupHistory([{ ...boxWithLeaders(), locked: true } as PdfMarkup])
    expectRefused(
      locked,
      () => deletePdfLeader(locked, 'box', { side: 'right', tip: 0 }, at),
      LOCKED_MARKUP_MESSAGE,
    )
  })
})

describe('a branch moved to another side (L4)', () => {
  it('moves the branch with its tips and the new knee', () => {
    const history = markupHistory([boxWithLeaders()])
    expect(movePdfLeaderBranch(history, 'box', 'right', 'top', { x: 60, y: 216 }, at).status).toBe(
      'committed',
    )
    expect(frame(history).leaders).toEqual([
      {
        side: 'top',
        knee: { x: 60, y: 216 },
        tips: [
          { x: 120, y: 220 },
          { x: 120, y: 180 },
        ],
      },
    ])
  })

  it('merges into the branch on that side, which keeps its knee', () => {
    const markup = boxWithLeaders()
    ;(markup.geometry as PdfTextFrameGeometry).leaders.push({
      side: 'top',
      knee: { x: 60, y: 216 },
      tips: [{ x: 60, y: 240 }],
    })
    const history = markupHistory([markup])
    movePdfLeaderBranch(history, 'box', 'right', 'top', { x: 70, y: 230 }, at)
    expect(frame(history).leaders).toEqual([
      {
        side: 'top',
        knee: { x: 60, y: 216 },
        tips: [
          { x: 60, y: 240 },
          { x: 120, y: 220 },
          { x: 120, y: 180 },
        ],
      },
    ])
  })

  it('onto its own side changes nothing', () => {
    const history = markupHistory([boxWithLeaders()])
    movePdfLeaderBranch(history, 'box', 'right', 'right', { x: 0, y: 0 }, at)
    expect(frame(history).leaders[0].knee).toEqual({ x: 86, y: 200 })
    expect(history.canUndo).toBe(false)
  })
})
