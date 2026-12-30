import { expect, it } from 'vitest'
import { deviceLayoutOf } from './device-layout'

it('names the layout from the window and its primary pointer', () => {
  const cases = [
    ['a phone upright', 390, 844, true, 'phone'],
    ['a phone on its side', 844, 390, true, 'phone'],
    ['a narrow window with a mouse', 500, 900, false, 'phone'],
    ['a low window with a mouse', 1200, 400, false, 'desktop'],
    ['a small tablet upright', 744, 1133, true, 'tablet'],
    ['a tablet on its side', 1366, 1024, true, 'tablet'],
    ['a laptop', 1440, 900, false, 'desktop'],
  ] as const
  for (const [name, width, height, coarse, layout] of cases)
    expect(deviceLayoutOf({ width, height, coarse }), name).toBe(layout)
})
