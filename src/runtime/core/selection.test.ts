import { describe, expect, it, vi } from 'vitest'
import { guardedSelection, sameIds } from './selection'

describe('guardedSelection', () => {
  it('keeps the current list for the same ids, so nothing renders', () => {
    const current = ['wall', 'column']
    const guard = vi.fn(() => null)
    expect(guardedSelection(current, ['wall', 'column'], guard, vi.fn())).toBe(current)
    expect(guardedSelection(current, () => ['wall', 'column'], guard, vi.fn())).toBe(current)
    expect(guard).not.toHaveBeenCalled()
  })

  it('applies another selection or order under the guard', () => {
    const current = ['wall', 'column']
    expect(guardedSelection(current, ['column', 'wall'], null, vi.fn())).toEqual(['column', 'wall'])
    const refused = vi.fn()
    expect(guardedSelection(current, ['door'], () => 'Locked', refused)).toBe(current)
    expect(refused).toHaveBeenCalledWith('Locked')
  })

  it('compares id lists in order', () => {
    expect(sameIds([], [])).toBe(true)
    expect(sameIds(['a'], ['a'])).toBe(true)
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameIds(['a'], ['a', 'b'])).toBe(false)
  })
})
