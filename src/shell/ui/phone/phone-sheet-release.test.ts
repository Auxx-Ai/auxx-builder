import { expect, it } from 'vitest'
import { phoneSheetRelease } from './phone-sheet-release'

it('settles a dragged sheet by its flick first, then by how far it went', () => {
  const cases = [
    ['tremble', { offset: 5, velocity: 2000, tall: false }, 'half'],
    ['short and slow', { offset: 40, velocity: 50, tall: false }, 'half'],
    ['short flick down', { offset: 40, velocity: 900, tall: false }, 'close'],
    ['far down', { offset: 200, velocity: 0, tall: false }, 'close'],
    ['far down, flicked back', { offset: 200, velocity: -900, tall: false }, 'half'],
    ['up', { offset: -200, velocity: 0, tall: false }, 'tall'],
    ['tall, down a little', { offset: 150, velocity: 0, tall: true }, 'half'],
    ['tall, all the way down', { offset: 500, velocity: 0, tall: true }, 'close'],
  ] as const
  for (const [name, drag, expected] of cases) expect(phoneSheetRelease(drag), name).toBe(expected)
})
