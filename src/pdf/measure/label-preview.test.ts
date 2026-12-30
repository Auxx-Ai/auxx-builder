import { describe, expect, it } from 'vitest'
import { markupHistory, testRectangle } from '../commands/test-fixtures'
import { labelFieldState, resolveMarkupLabel } from './label-preview'
import type { PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'

const FIELDS: PdfField[] = Array.from({ length: 50 }, (_, i) => ({
  id: `field-${i}`,
  name: `Field ${i}`,
  kind: 'choice',
  order: i,
  choices: [],
}))

/** `markup` counting the copies a sample's resolve makes of it (`{ ...markup, labelText }`). */
function counted(markup: PdfMarkup) {
  const copies = { count: 0 }
  const proxy = new Proxy(markup, {
    ownKeys(target) {
      copies.count++
      return Reflect.ownKeys(target)
    },
  })
  return { markup: proxy, copies }
}

describe('labelFieldState badge samples', () => {
  it('resolves none until one is read, then only that one, once', () => {
    const { document } = markupHistory([testRectangle('r')], { fields: FIELDS })
    const { markup, copies } = counted(document.records.markups[0])
    const state = labelFieldState(document, [markup])!
    expect(state.badges.length).toBeGreaterThan(1)
    expect(copies.count).toBe(0)
    expect(state.badges[0].sample).toBeTypeOf('string')
    expect(copies.count).toBe(1)
    expect(state.badges[0].sample).toBeTypeOf('string')
    expect(copies.count).toBe(1)
  })

  it('reads the same samples as resolving each badge on the first markup', () => {
    const { document } = markupHistory([testRectangle('a'), testRectangle('b')], { fields: FIELDS })
    const markups = document.records.markups
    const state = labelFieldState(document, markups)!
    for (const badge of state.badges)
      expect(badge.sample).toBe(
        resolveMarkupLabel(document, markups[0], `[${badge.key}]`).lines.join(' '),
      )
    // A spread or a comparison reads them as plain values.
    expect({ ...state.badges[0] }.sample).toBe(state.badges[0].sample)
  })
})
