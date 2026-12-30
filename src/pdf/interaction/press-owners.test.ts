import { describe, expect, it } from 'vitest'
import { layerOwnsPointer } from '../../scene/interaction/pick-registry'
import { createOwnedPress, registerPdfPressOwner } from './press-owners'

describe('PDF press owners', () => {
  it('asks every owner on the model layer and unregisters with the last one', () => {
    const canvas = {} as HTMLCanvasElement
    const event = { button: 0 } as MouseEvent
    const drag = registerPdfPressOwner(canvas, () => false)
    const regions = registerPdfPressOwner(canvas, () => true)
    expect(layerOwnsPointer(canvas, 'model', event)).toBe(true)
    regions()
    expect(layerOwnsPointer(canvas, 'model', event)).toBe(false)
    drag()
    expect(layerOwnsPointer(canvas, 'model', event)).toBe(false)
  })
})

describe('a press another layer owns (createOwnedPress)', () => {
  const at = (x: number) => ({ x, y: 0 })
  const LEFT = 1

  it('holds hover from the press to the release, its one change when it first travels', () => {
    const owned = createOwnedPress(3)
    expect(owned.held).toBe(false)
    expect(owned.move(1, at(0), 0)).toBe('free')
    owned.press(1, at(0))
    expect(owned.held).toBe(true)
    expect(owned.move(1, at(2), LEFT)).toBe('held')
    expect(owned.move(1, at(10), LEFT)).toBe('travelled')
    expect(owned.move(1, at(500), LEFT)).toBe('held')
    expect(owned.release(1)).toBe(true)
    expect(owned.held).toBe(false)
    expect(owned.release(1)).toBe(false)
    expect(owned.move(1, at(500), 0)).toBe('free')
  })

  it('leaves another pointer alone', () => {
    const owned = createOwnedPress(3)
    owned.press(1, at(0))
    expect(owned.move(2, at(50), 0)).toBe('free')
    expect(owned.release(2)).toBe(false)
    expect(owned.held).toBe(true)
  })

  it('is free again at a move without the button: the release was not seen', () => {
    const owned = createOwnedPress(3)
    owned.press(1, at(0))
    expect(owned.move(1, at(1), 0)).toBe('free')
    expect(owned.held).toBe(false)
  })
})
