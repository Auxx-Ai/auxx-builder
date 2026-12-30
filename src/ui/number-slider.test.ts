/** `NumberSlider`'s typed maximum and live drags. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NumberSlider, releaseNumberSlider } from './number-slider'

describe('NumberSlider', () => {
  it('rests at its end and shows the real value above its maximum', () => {
    const html = renderToStaticMarkup(
      createElement(NumberSlider, {
        label: 'Amount',
        value: 250,
        mixed: false,
        min: 0,
        max: 100,
        typedMax: 1000,
        step: 1,
        unit: '%',
        onCommit: () => null,
      }),
    )
    const slider = html.match(/<input[^>]*type="range"[^>]*>/)![0]
    expect(slider).toContain('max="100"')
    expect(slider).toContain('value="100"')
    expect(slider).toContain('aria-valuetext="250%"')
    expect(html.replace(slider, '')).toContain('value="250"')
  })

  it('a release commits the drag once, then ends the draft, also when refused', () => {
    for (const refusal of [null, 'Locked']) {
      const calls: unknown[] = []
      const write = (value: number) => (calls.push(['commit', value]), refusal)
      const onDraft = (value: number | null) => void calls.push(['draft', value])
      releaseNumberSlider(60, write, onDraft)
      // The blur after a pointer release has no drag left to end.
      releaseNumberSlider(null, write, onDraft)
      expect(calls, String(refusal)).toEqual([
        ['commit', 60],
        ['draft', null],
      ])
    }
  })
})
