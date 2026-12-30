import { describe, expect, it, vi } from 'vitest'
import { keepUnchanged, typedText } from './draft-stability'

describe('keepUnchanged', () => {
  const previous = {
    name: 'C8',
    fieldDefaults: {
      a: { kind: 'constant', value: 1 },
      b: { kind: 'formula', text: 'x + 1' },
    },
    guide: { entryIds: ['size', 'grade'] },
  }

  it('returns the previous object when a clone holds the same values', () => {
    expect(keepUnchanged(previous, structuredClone(previous))).toBe(previous)
  })

  it('keeps every part but the one edited, so a memoized row sees only its own change', () => {
    const next = structuredClone(previous)
    next.fieldDefaults.a.value = 2
    const out = keepUnchanged(previous, next)
    expect(out).toEqual(next)
    expect(out).not.toBe(previous)
    expect(out.fieldDefaults.a).not.toBe(previous.fieldDefaults.a)
    expect(out.fieldDefaults.b).toBe(previous.fieldDefaults.b)
    expect(out.guide).toBe(previous.guide)
  })

  it('sees a key added, a key removed and a list that changed length or order', () => {
    const added = keepUnchanged<Record<string, unknown>>({ a: 1 }, { a: 1, b: 2 })
    expect(added).toEqual({ a: 1, b: 2 })
    const removed = keepUnchanged<Record<string, unknown>>({ a: 1, b: 2 }, { a: 1 })
    expect(removed).toEqual({ a: 1 })
    expect(keepUnchanged<Record<string, unknown>>({ a: undefined }, { b: undefined })).toEqual({
      b: undefined,
    })
    expect(keepUnchanged([1, 2], [1])).toEqual([1])
    expect(keepUnchanged([1, 2], [1, 2, 3])).toEqual([1, 2, 3])
    expect(keepUnchanged([1, 2], [2, 1])).toEqual([2, 1])
  })

  it('keeps an unchanged list item while another changes', () => {
    const first = { id: 'a' }
    const out = keepUnchanged([first, { id: 'b' }], [{ id: 'a' }, { id: 'c' }])
    expect(out).toEqual([{ id: 'a' }, { id: 'c' }])
    expect(out[0]).toBe(first)
  })
})

describe('typedText', () => {
  it('holds the latest text at once and tells listeners only of a change', () => {
    const name = typedText('C8')
    const listener = vi.fn()
    const stop = name.subscribe(listener)
    name.set('C8 ')
    expect(name.get()).toBe('C8 ')
    expect(listener).toHaveBeenCalledTimes(1)
    name.set('C8 ')
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    name.set('C9')
    expect(name.get()).toBe('C9')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
