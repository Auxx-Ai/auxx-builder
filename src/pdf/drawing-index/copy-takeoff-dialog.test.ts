import { describe, expect, it } from 'vitest'
import { toggledCopyConditions } from './copy-takeoff-dialog'

describe('toggledCopyConditions', () => {
  const all = ['a', 'b', 'c']

  it('unticking a row of every condition keeps the others', () => {
    expect(toggledCopyConditions(null, all, ['b'], false)).toEqual(new Set(['a', 'c']))
  })

  it('is every condition again once the last row is ticked', () => {
    expect(toggledCopyConditions(new Set(['a', 'c']), all, ['b'], true)).toBeNull()
  })

  it('unticks a Shift range at once, down to none', () => {
    expect(toggledCopyConditions(new Set(['a', 'b']), all, ['a', 'b'], false)).toEqual(new Set())
  })
})
