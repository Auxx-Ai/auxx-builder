import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createShellSlots } from './shell-slots'

beforeEach(() => {
  // No DOM in the unit tests: the elements need only a dataset and a style. Unstubbed after each test.
  vi.stubGlobal('document', { createElement: () => ({ dataset: {}, style: {} }) })
})

describe('createShellSlots', () => {
  it('gives each app one element per slot', () => {
    const store = createShellSlots()
    const pdf = store.host('pdf', 'notices')
    expect(store.host('pdf', 'notices')).toBe(pdf)
    expect(store.host('design', 'notices')).not.toBe(pdf)
    expect(pdf.dataset.shellApp).toBe('pdf')
  })

  it('keeps values per app and tells listeners of changes only', () => {
    const store = createShellSlots()
    const listener = vi.fn()
    store.subscribe(listener)
    store.setValue('pdf', 'fileDrop', null)
    expect(store.value('pdf', 'fileDrop')).toBeNull()
    expect(store.value('design', 'fileDrop')).toBeUndefined()
    store.setValue('pdf', 'fileDrop', null)
    expect(listener).toHaveBeenCalledTimes(1)
    store.setValue('pdf', 'fileDrop', undefined)
    expect(store.value('pdf', 'fileDrop')).toBeUndefined()
    store.setValue('pdf', 'fileDrop', undefined)
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
