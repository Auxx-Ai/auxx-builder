import { BatchedText, Text } from 'troika-three-text'
import { describe, expect, it } from 'vitest'
import { flushMicrotasks } from '../../test-support/async'
import { keepTextLayouts, takeTextLayout } from './laid-out-text'

/** A block of `text`, its layouts kept, counting the worker layouts it starts. */
function block(text: string, fontSize: number) {
  const made = new Text()
  made.font = 'font.woff'
  made.text = text
  made.fontSize = fontSize
  keepTextLayouts(made)
  return made
}

/** Ends `made`'s layout as the worker's answer does: two glyphs, `fontSize` wide each. */
function layOut(made: Text) {
  const { text, fontSize: s } = made
  const layout = {
    parameters: { text, fontSize: s },
    glyphBounds: new Float32Array([0, 0, s, s, s, 0, 2 * s, s]),
    glyphAtlasIndices: new Uint16Array([4, 9]),
    blockBounds: [0, 0, 2 * s, s],
    chunkedBounds: [{ start: 0, end: 2, rect: [0, 0, 2 * s, s] }],
    glyphColors: null,
  }
  const own = made as unknown as { _needsSync: boolean; _textRenderInfo: typeof layout }
  own._needsSync = false
  own._textRenderInfo = layout
  const geometry = made.geometry as unknown as { updateGlyphs(...args: unknown[]): void }
  geometry.updateGlyphs(
    layout.glyphBounds,
    layout.glyphAtlasIndices,
    layout.blockBounds,
    layout.chunkedBounds,
    null,
  )
  made.dispatchEvent({ type: 'synccomplete' })
}

const bounds = (made: Text) => [
  ...(made.geometry.getAttribute('aTroikaGlyphBounds').array as Float32Array),
]

describe('kept text layouts', () => {
  it('shows a text laid out before at once, at its own size, without the worker', () => {
    expect(takeTextLayout(block('A1', 2))).toBe(false)
    const first = block('A1', 2)
    layOut(first)
    const next = block('A1', 20)
    let started = 0,
      completed = 0
    next.addEventListener('syncstart', () => started++)
    next.addEventListener('synccomplete', () => completed++)
    expect(takeTextLayout(next)).toBe(true)
    next.sync()
    expect([started, completed]).toEqual([0, 1])
    expect(bounds(next)).toEqual([0, 0, 20, 20, 20, 0, 40, 20])
    expect(next.geometry.boundingBox!.max.x).toBe(40)
    // Each block has arrays of its own.
    expect(bounds(first)).toEqual([0, 0, 2, 2, 2, 0, 4, 2])
    // Another font or text waits for its own layout.
    const other = block('A1', 2)
    other.font = 'other.woff'
    expect(takeTextLayout(other)).toBe(false)
    expect(takeTextLayout(block('A2', 2))).toBe(false)
  })

  it('packs such texts into a batch before the next frame', async () => {
    layOut(block('B1', 1))
    const batch = new BatchedText()
    const members = [1, 3].map((size) => block('B1', size))
    for (const member of members) {
      takeTextLayout(member)
      batch.addText(member)
    }
    batch.sync()
    await flushMicrotasks(5)
    expect(bounds(batch)).toHaveLength(16)
    expect(bounds(batch).slice(8)).toEqual([0, 0, 3, 3, 3, 0, 6, 3])
  })

  it('skips non-positive or NaN font sizes so troika handles them cleanly', () => {
    layOut(block('C1', 2))
    for (const fontSize of [0, -5, Number.NaN]) {
      const next = block('C1', fontSize)
      let completed = 0
      next.addEventListener('synccomplete', () => completed++)
      expect(takeTextLayout(next), String(fontSize)).toBe(false)
      expect(completed, String(fontSize)).toBe(0)
      expect((next as unknown as { _needsSync: boolean })._needsSync, String(fontSize)).toBe(true)
    }
  })
})
