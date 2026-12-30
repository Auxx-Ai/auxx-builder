import { describe, expect, it, vi } from 'vitest'
import { createPdfEdgeHoverStore, type PdfEdgeHover } from './edge-hover-store'

const hover = (markupId: string, loop: number, index: number): PdfEdgeHover => ({
  markupId,
  edge: { loop, index },
})

describe('createPdfEdgeHoverStore', () => {
  it('starts on no edge, and a handler reads the latest without subscribing', () => {
    const store = createPdfEdgeHoverStore()
    expect(store.get()).toBeNull()
    const edge = hover('a', 0, 1)
    store.set(edge)
    expect(store.get()).toBe(edge)
    store.set(null)
    expect(store.get()).toBeNull()
  })

  it('tells its readers of another edge, and not of the same one', () => {
    const store = createPdfEdgeHoverStore()
    const listener = vi.fn()
    store.subscribe(listener)
    store.set(null)
    expect(listener).toHaveBeenCalledTimes(0)
    store.set(hover('a', 0, 1))
    expect(listener).toHaveBeenCalledTimes(1)
    const first = store.get()
    store.set(hover('a', 0, 1))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.get()).toBe(first)
    store.set(hover('a', 0, 2))
    store.set(hover('a', 1, 2))
    store.set(hover('b', 1, 2))
    expect(listener).toHaveBeenCalledTimes(4)
    store.set(null)
    expect(listener).toHaveBeenCalledTimes(5)
  })

  it('stops telling a reader that left, while the others still hear', () => {
    const store = createPdfEdgeHoverStore()
    const gone = vi.fn()
    const stays = vi.fn()
    const leave = store.subscribe(gone)
    store.subscribe(stays)
    leave()
    store.set(hover('a', 0, 0))
    expect(gone).not.toHaveBeenCalled()
    expect(stays).toHaveBeenCalledTimes(1)
  })

  it('keeps one store per call', () => {
    const one = createPdfEdgeHoverStore()
    one.set(hover('a', 0, 0))
    expect(createPdfEdgeHoverStore().get()).toBeNull()
  })
})
