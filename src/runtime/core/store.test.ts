import { describe, expect, it, vi } from 'vitest'
import { createStore } from './store'

describe('editor runtime store', () => {
  it('notifies a cell listener once per batch, after the outermost batch ends', () => {
    const store = createStore()
    const a = store.cell(0, 'a')
    const listener = vi.fn(() => expect(a.get()).toBe(3))
    store.subscribe(a, listener)
    store.batch(() => {
      a.set(1)
      store.batch(() => a.set(2))
      a.set(3)
      expect(listener).not.toHaveBeenCalled()
    })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('ignores a write of an equal value', () => {
    const store = createStore()
    const a = store.cell('x', 'a')
    const listener = vi.fn()
    store.subscribe(a, listener)
    a.set('x')
    expect(listener).not.toHaveBeenCalled()
  })

  it('recomputes a derived value only when one of its dependencies changed', () => {
    const store = createStore()
    const a = store.cell(1, 'a')
    const unrelated = store.cell(0, 'unrelated')
    const compute = vi.fn(() => a.get() * 2)
    const double = store.derived('double', [a], compute)
    const quad = store.derived('quad', [double], () => double.get() * 2)
    expect(quad.get()).toBe(4)
    unrelated.set(1)
    expect(quad.get()).toBe(4)
    expect(compute).toHaveBeenCalledTimes(1)
    a.set(2)
    expect(quad.get()).toBe(8)
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('tells a derived value listener only when the derived value changed', () => {
    const store = createStore()
    const a = store.cell(1, 'a')
    const sign = store.derived('sign', [a], () => Math.sign(a.get()))
    const listener = vi.fn()
    store.subscribe(sign, listener)
    a.set(5)
    expect(listener).not.toHaveBeenCalled()
    a.set(-1)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('stops notifying after unsubscribe', () => {
    const store = createStore()
    const a = store.cell(0, 'a')
    const double = store.derived('double', [a], () => a.get() * 2)
    const onCell = vi.fn()
    const onDerived = vi.fn()
    const offCell = store.subscribe(a, onCell)
    const offDerived = store.subscribe(double, onDerived)
    a.set(1)
    offCell()
    offDerived()
    a.set(2)
    expect(onCell).toHaveBeenCalledTimes(1)
    expect(onDerived).toHaveBeenCalledTimes(1)
  })

  it('reports each write to onWrite with the previous value', () => {
    const store = createStore()
    const a = store.cell(1, 'a')
    const writes: [string, unknown, unknown][] = []
    store.onWrite = (cell, previous) => writes.push([cell.name, previous, cell.get()])
    a.set(2)
    a.set(2)
    expect(writes).toEqual([['a', 1, 2]])
  })
})
