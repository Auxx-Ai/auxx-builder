import { describe, expect, it } from 'vitest'
import { FOLD_CARD_HEIGHT, foldCardOffset, foldCardPlace } from './fold-card-place'

const ROOM = { width: 1000, height: 420 }
const BAR = { top: 374, left: 12, right: 800 }
const area = [
  { x: 100, y: 300 },
  { x: 200, y: 340 },
]

describe('foldCardPlace', () => {
  it('opens beside the area, level with its top, when nothing is in the way', () => {
    expect(
      foldCardPlace(
        [
          { x: 100, y: 40 },
          { x: 200, y: 90 },
        ],
        ROOM,
        BAR,
      ),
    ).toEqual({
      left: 212,
      top: 40,
    })
  })

  it('flips to the left of an area at the right edge', () => {
    const at = [
      { x: 800, y: 40 },
      { x: 900, y: 90 },
    ]
    expect(foldCardPlace(at, ROOM, null).left).toBe(488)
  })

  it('stands above the toolbar where it would run under it', () => {
    const { top } = foldCardPlace(area, ROOM, BAR)
    expect(top).toBe(BAR.top - FOLD_CARD_HEIGHT - 8)
    expect(top + FOLD_CARD_HEIGHT).toBeLessThanOrEqual(BAR.top)
  })

  it('needs no room for a toolbar it does not meet', () => {
    const beside = { top: 374, left: 12, right: 100 }
    expect(foldCardPlace(area, ROOM, beside).top).toBe(ROOM.height - FOLD_CARD_HEIGHT - 8)
  })

  it('stays inside a view too short to clear the toolbar', () => {
    const short = { width: 1000, height: 220 }
    expect(foldCardPlace(area, short, { top: 174, left: 12, right: 800 }).top).toBe(8)
  })
})

describe('foldCardOffset', () => {
  const place = { left: 212, top: 176 }

  it('keeps a moved card inside the view', () => {
    expect(foldCardOffset(place, { x: -1000, y: -1000 }, ROOM)).toEqual({ x: -204, y: -168 })
    expect(foldCardOffset(place, { x: 2000, y: 2000 }, ROOM)).toEqual({ x: 480, y: 46 })
  })

  it('lets a card be dropped over the toolbar', () => {
    expect(foldCardOffset(place, { x: 0, y: 40 }, ROOM)).toEqual({ x: 0, y: 40 })
  })
})
