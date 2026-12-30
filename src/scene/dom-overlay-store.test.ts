import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { createOverlayHub, sameOverlayNode, type OverlayEntry } from './dom-overlay-store'

function Badge(_props: { text: string; at?: object }) {
  return null
}

function harness() {
  const renders: { host: object; nodes: unknown[]; sync: boolean }[] = []
  const disposed: object[] = []
  const counts = { updates: 0, commits: 0, skipped: 0 }
  let pending: (() => void) | null = null
  const hub = createOverlayHub<object, string>({
    sink: (host) => ({
      render: (entries: readonly OverlayEntry<string>[], sync) =>
        renders.push({ host, nodes: entries.map((entry) => entry.node), sync }),
      dispose: () => disposed.push(host),
    }),
    schedule: (flush) => {
      expect(pending, 'one flush scheduled at a time').toBeNull()
      pending = flush
    },
    count: (key) => counts[key]++,
  })
  const tick = () => {
    const flush = pending
    pending = null
    flush?.()
  }
  return { hub, renders, disposed, counts, tick }
}

describe('overlay hub', () => {
  it('renders the overlays changed in one tick once, per host', () => {
    const { hub, renders, counts, tick } = harness()
    const [left, right] = [{}, {}]
    const a = hub.add(left, 'a')
    const b = hub.add(left, 'b')
    const c = hub.add(right, 'c')
    a.set('one')
    b.set('two')
    a.set('three')
    c.set('other')
    expect(renders).toHaveLength(0)
    tick()
    expect(renders).toEqual([
      { host: left, nodes: ['three', 'two'], sync: false },
      { host: right, nodes: ['other'], sync: false },
    ])
    expect(counts).toMatchObject({ updates: 4, commits: 2 })
    expect(hub.roots()).toBe(2)
  })

  it('renders nothing for an unchanged node and keeps the first reference', () => {
    const { hub, renders, counts, tick } = harness()
    const host = {}
    const a = hub.add(host, 'a')
    const at = {}
    const first = createElement(Badge, { text: 'x', at })
    a.set(first)
    tick()
    a.set(createElement(Badge, { text: 'x', at }))
    a.set(first)
    tick()
    expect(renders).toHaveLength(1)
    expect(counts).toEqual({ updates: 1, commits: 1, skipped: 2 })
    // A sibling's change hands the unchanged overlay its old element, so its leaf can bail out.
    hub.add(host, 'b').set('new')
    tick()
    expect(renders[1].nodes[0]).toBe(first)
  })

  it('makes no root while every overlay of a host shows nothing', () => {
    const { hub, renders, tick } = harness()
    const a = hub.add({}, 'a')
    a.set(null)
    a.remove()
    tick()
    expect(renders).toHaveLength(0)
    expect(hub.roots()).toBe(0)
  })

  it('renders at once when an overlay leaves and disposes of the root with the last one', () => {
    const { hub, renders, disposed, tick } = harness()
    const host = {}
    const a = hub.add(host, 'a')
    const b = hub.add(host, 'b')
    a.set('one')
    b.set('two')
    tick()
    const gone: string[] = []
    a.remove(() => gone.push('a'))
    a.set('late')
    expect(gone).toEqual([])
    tick()
    expect(renders.at(-1)).toEqual({ host, nodes: ['two'], sync: true })
    expect(gone).toEqual(['a'])
    b.remove(() => gone.push('b'))
    // StrictMode: the owner mounts again before the flush, and the root is kept.
    const again = hub.add(host, 'b2')
    again.set('back')
    tick()
    expect(disposed).toEqual([])
    expect(renders.at(-1)).toEqual({ host, nodes: ['back'], sync: true })
    again.remove(() => gone.push('b2'))
    tick()
    expect(disposed).toEqual([host])
    expect(gone).toEqual(['a', 'b', 'b2'])
    expect(hub.roots()).toBe(0)
    // The host starts over with a new root.
    hub.add(host, 'c').set('fresh')
    tick()
    expect(hub.roots()).toBe(1)
  })
})

describe('sameOverlayNode', () => {
  it('equates one element with the same type, key and shallow props, and nothing deeper', () => {
    const at = {}
    const badge = (props: { text: string; at?: object }, key?: string) =>
      createElement(Badge, { ...props, key })
    const cases: [unknown, unknown, boolean][] = [
      [null, null, true],
      ['a', 'a', true],
      [null, badge({ text: 'x' }), false],
      [badge({ text: 'x', at }), badge({ text: 'x', at }), true],
      [badge({ text: 'x' }), badge({ text: 'y' }), false],
      [badge({ text: 'x', at: {} }), badge({ text: 'x', at: {} }), false],
      [badge({ text: 'x' }), badge({ text: 'x', at }), false],
      [badge({ text: 'x' }, 'k1'), badge({ text: 'x' }, 'k2'), false],
      [badge({ text: 'x' }), createElement('div', { text: 'x' }), false],
      [
        createElement('div', null, badge({ text: 'x' })),
        createElement('div', null, badge({ text: 'x' })),
        false,
      ],
      [[badge({ text: 'x' })], [badge({ text: 'x' })], false],
    ]
    cases.forEach(([previous, next, same], index) =>
      expect(sameOverlayNode(previous as never, next as never), `case ${index}`).toBe(same),
    )
  })
})
