import { afterEach, describe, expect, it, vi } from 'vitest'
import { INTERACTION_DEFAULTS } from '../../../config/editor-policy'
import { createLetterKeys } from '../../actions/keys'
import { asDom } from '../../../test-support/fake-windows'
import { clearChordPrefix, createChordHighlight, showChordPrefix } from './chord-highlight'

/** Just the DOM the highlight touches: attributes and `[name]` descendant queries; counts writes. */
class FakeNode {
  readonly attributes = new Map<string, string>()
  writes = 0
  constructor(
    attributes: Record<string, string> = {},
    readonly children: FakeNode[] = [],
  ) {
    for (const [name, value] of Object.entries(attributes)) this.attributes.set(name, value)
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  setAttribute(name: string, value: string) {
    this.writes++
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.writes++
    this.attributes.delete(name)
  }
  querySelectorAll(selector: string): FakeNode[] {
    const name = /^\[([\w-]+)\]$/.exec(selector)?.[1]
    if (!name) throw new Error(`unsupported selector ${selector}`)
    return this.children.flatMap((child) => [
      ...(child.hasAttribute(name) ? [child] : []),
      ...child.querySelectorAll(selector),
    ])
  }
}

const badge = (chord?: string) =>
  new FakeNode({ 'data-ribbon-badge': '', ...(chord ? { 'data-badge-chord': chord } : {}) })

/** A document with two ribbons (two tiles) and the badges of `wa`, `wb`, `of` and a single key. */
function ribbonDocument() {
  const badges = { wa: badge('wa'), wb: badge('wb'), of: badge('of'), single: badge() }
  const ribbons = [
    new FakeNode({ 'data-ribbon': '' }, [new FakeNode({}, [badges.wa, badges.of]), badges.single]),
    new FakeNode({ 'data-ribbon': '' }, [badges.wb]),
  ]
  const root = new FakeNode({}, ribbons)
  const nodes = [...ribbons, ...Object.values(badges)]
  return {
    doc: asDom<Document>(root),
    ribbons,
    badges,
    writes: () => nodes.reduce((sum, node) => sum + node.writes, 0),
    matched: () =>
      Object.entries(badges)
        .filter(([, node]) => node.hasAttribute('data-chord-match'))
        .map(([chord]) => chord),
    prefixes: () => ribbons.map((ribbon) => ribbon.getAttribute('data-chord-prefix')),
  }
}

describe('chord highlight (ribbon-shortcut-badges.md RSB-D9)', () => {
  afterEach(() => vi.useRealTimers())

  it('marks the ribbons and the badges a prefix reaches, writes only changes and clears all', () => {
    const one = ribbonDocument()
    const other = ribbonDocument()
    showChordPrefix(one.doc, 'w')
    expect(one.prefixes()).toEqual(['w', 'w'])
    expect(one.matched()).toEqual(['wa', 'wb'])
    expect(other.writes()).toBe(0)
    // The same prefix again writes nothing; another letter moves the marks.
    const written = one.writes()
    showChordPrefix(one.doc, 'w')
    expect(one.writes()).toBe(written)
    showChordPrefix(one.doc, 'o')
    expect(one.prefixes()).toEqual(['o', 'o'])
    expect(one.matched()).toEqual(['of'])
    clearChordPrefix(one.doc)
    expect(one.prefixes()).toEqual([null, null])
    expect(one.matched()).toEqual([])
    // Clearing a clear document costs nothing.
    clearChordPrefix(other.doc)
    expect(other.writes()).toBe(0)
  })

  it('clears at the end of the chord window and when another document is lit', () => {
    vi.useFakeTimers()
    const one = ribbonDocument()
    const other = ribbonDocument()
    let target = one.doc
    const highlight = createChordHighlight(() => target)
    highlight.show('w')
    vi.advanceTimersByTime(INTERACTION_DEFAULTS.chordWindowMs - 1)
    expect(one.matched()).toEqual(['wa', 'wb'])
    vi.advanceTimersByTime(1)
    expect(one.prefixes()).toEqual([null, null])
    expect(one.matched()).toEqual([])
    highlight.show('w')
    target = other.doc
    highlight.show('o')
    expect(one.prefixes()).toEqual([null, null])
    expect(other.matched()).toEqual(['of'])
    highlight.clear()
    expect(other.prefixes()).toEqual([null, null])
  })

  it('is lit by the PDF and Estimator letters while a live chord is pending (createLetterKeys)', () => {
    vi.useFakeTimers()
    const one = ribbonDocument()
    const ran: string[] = []
    const definitions = [
      { id: 'wall', label: 'Wall', bindings: [{ chord: 'wa' }] },
      { id: 'x-key', label: 'X', bindings: [{ key: 'x' }] },
    ]
    const letters = createLetterKeys(
      definitions,
      (id) => ran.push(id),
      {
        windowMs: INTERACTION_DEFAULTS.chordWindowMs,
        waitMs: INTERACTION_DEFAULTS.chordWaitMs,
        now: () => Date.now(),
        setTimer: (run, ms) => setTimeout(run, ms),
        clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      },
      { chordDocument: () => one.doc },
    )
    letters.press('w')
    expect(one.prefixes()).toEqual(['w', 'w'])
    letters.press('a')
    expect(ran).toEqual(['wall'])
    expect(one.prefixes()).toEqual([null, null])
    // A letter that starts no chord lights nothing.
    const written = one.writes()
    letters.press('x')
    expect(one.writes()).toBe(written)
    // The chord window ends without a second letter; Escape (`cancel`) clears as well.
    letters.press('w')
    vi.advanceTimersByTime(INTERACTION_DEFAULTS.chordWindowMs)
    expect(one.prefixes()).toEqual([null, null])
    letters.press('w')
    letters.cancel()
    expect(one.matched()).toEqual([])
  })
})
