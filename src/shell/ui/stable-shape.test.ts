import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { keepShape, prepareShape } from './stable-shape'

/** A resolved action as an app builds it on each render: a new object and a new handler. */
const action = (id: string, run: () => void, extra: Record<string, unknown> = {}) => ({
  id,
  label: id,
  disabled: false,
  surfaces: ['menu'],
  run,
  ...extra,
})

describe('keepShape', () => {
  it('keeps a list rebuilt with the same values, and its handlers run the latest ones', () => {
    const first = vi.fn()
    const kept = keepShape(undefined, [action('delete', first), action('copy', vi.fn())])
    const latest = vi.fn()
    const again = keepShape(kept, [action('delete', latest), action('copy', vi.fn())])
    expect(again).toBe(kept)
    again[0].run()
    expect(latest).toHaveBeenCalledOnce()
    expect(first).not.toHaveBeenCalled()
  })

  it('gives a new list when one item changes, keeping the items that did not', () => {
    const kept = keepShape(undefined, [action('delete', vi.fn()), action('copy', vi.fn())])
    const next = keepShape(kept, [
      action('delete', vi.fn(), { disabled: true }),
      action('copy', vi.fn()),
    ])
    expect(next).not.toBe(kept)
    expect(next[0]).not.toBe(kept[0])
    expect(next[0].disabled).toBe(true)
    expect(next[1]).toBe(kept[1])
  })

  it("matches items by id: a handler handed out stays its action's when the list reorders", () => {
    const deleteRun = vi.fn()
    const kept = keepShape(undefined, [action('delete', vi.fn()), action('copy', vi.fn())])
    const heldRun = kept[0].run
    const next = keepShape(kept, [action('copy', vi.fn()), action('delete', deleteRun)])
    expect(next[1]).toBe(kept[0])
    heldRun()
    expect(deleteRun).toHaveBeenCalledOnce()
  })

  it('compares elements and stores by identity', () => {
    const store = { subscribe: () => () => {}, read: () => null }
    const kept = keepShape(undefined, [action('a', vi.fn(), { liveDisabled: store })])
    expect(keepShape(kept, [action('a', vi.fn(), { liveDisabled: store })])).toBe(kept)
    const other = { subscribe: () => () => {}, read: () => null }
    const next = keepShape(kept, [action('a', vi.fn(), { liveDisabled: other })])
    expect((next[0] as Record<string, unknown>).liveDisabled).toBe(other)
    const element = { content: createElement('span', null, 'A') }
    const withElement = keepShape(undefined, element)
    expect(keepShape(withElement, { content: createElement('span', null, 'A') })).not.toBe(
      withElement,
    )
  })
})

it('keeps visible commands live until the matching transition commits', () => {
  const first = vi.fn()
  const dropped = vi.fn()
  const latest = vi.fn()
  const visible = keepShape(undefined, [action('delete', first), action('copy', vi.fn())])
  prepareShape(visible, [action('delete', dropped)])
  const next = prepareShape(visible, [
    action('copy', vi.fn(), { checked: true }),
    action('delete', latest),
  ])
  expect(next.value[1]).toBe(visible[0])
  visible[0].run()
  expect(first).toHaveBeenCalledOnce()
  next.commit()
  visible[0].run()
  expect(latest).toHaveBeenCalledOnce()
  expect(dropped).not.toHaveBeenCalled()
})
