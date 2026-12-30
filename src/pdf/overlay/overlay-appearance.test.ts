import { describe, expect, it } from 'vitest'
import { tonePixel } from '../appearance/tone'
import { OVERLAY_LEGEND_OVER_NOTE } from './live-overlay'
import {
  OVERLAY_LEGEND_OVER_NOTE_DARK,
  overlayDarkSharedLift,
  overlayDisplayColor,
  overlayLegendAsShown,
  overlayTileStages,
} from './overlay-appearance'

const channels = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)

describe('overlayDisplayColor', () => {
  it('leaves Original exactly as saved', () => {
    expect(overlayDisplayColor('#FF0000', 'original')).toBe('#FF0000')
  })

  it('makes black the page’s ink: light on Dark, black on Dim', () => {
    const ink = tonePixel('dark', [0, 0, 0])
    channels(overlayDisplayColor('#000000', 'dark')).forEach((channel, i) =>
      expect(channel).toBeCloseTo(ink[i], 2),
    )
    expect(overlayDisplayColor('#000000', 'dim')).toBe('#000000')
  })

  it('keeps each pair’s two sheets apart on Dark, and neither on the paper', () => {
    for (const [page, other] of [
      ['#00a000', '#ff0000'],
      ['#00a000', '#ff00ff'],
      ['#00a0c0', '#ff0000'],
    ]) {
      const a = channels(overlayDisplayColor(page, 'dark'))
      const b = channels(overlayDisplayColor(other, 'dark'))
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.4)
      for (const shown of [a, b]) expect(Math.max(...shown)).toBeGreaterThan(0.55)
    }
  })

  it('never passes the light ink on Dark, so a line on both can be lifted to it', () => {
    const ink = tonePixel('dark', [0, 0, 0])
    for (const color of ['#ff0000', '#ff00ff', '#00a0c0', '#0000ff', '#ffa500']) {
      channels(overlayDisplayColor(color, 'dark')).forEach((channel, i) =>
        expect(channel).toBeLessThanOrEqual(ink[i] + 0.005),
      )
      overlayDarkSharedLift(color).forEach((lift) => expect(lift).toBeGreaterThanOrEqual(0))
    }
  })

  it('keeps a color it cannot read', () => {
    expect(overlayDisplayColor('rebeccapurple', 'dark')).toBe('rebeccapurple')
  })
})

describe('overlayTileStages', () => {
  it('draws Original as it always did, with or without photos', () => {
    expect(overlayTileStages('original', true, 2)).toEqual(['multiply'])
    expect(overlayTileStages('original', false, 2)).toEqual(['plain'])
  })

  it('keeps alpha-blended looks to one draw', () => {
    expect(overlayTileStages('dim', false, 2)).toEqual(['plain'])
    expect(overlayTileStages('dark', false, 2)).toEqual(['plain'])
  })

  it('multiplies on Dim, with a draw for photos only where there are any', () => {
    expect(overlayTileStages('dim', true, 0)).toEqual(['multiply'])
    expect(overlayTileStages('dim', true, 1)).toEqual(['multiply', 'photo'])
  })

  it('takes two draws in Two colors on Dark', () => {
    expect(overlayTileStages('dark', true, 0)).toEqual(['dark-ink', 'dark-shared'])
  })
})

describe('overlayLegendAsShown', () => {
  const legend = {
    title: 'Overlay: Rev 2',
    rows: [
      { color: '#00a000', label: 'Added in Rev 3' },
      { color: '#ff0000', label: 'Removed (only in Rev 2)' },
      { color: '#000000', label: 'Unchanged' },
      { color: null, label: 'As drawn' },
    ],
    note: OVERLAY_LEGEND_OVER_NOTE,
  }

  it('is the legend itself on Original', () => {
    expect(overlayLegendAsShown(legend, 'original')).toBe(legend)
  })

  it('states the colors drawn on Dark, the words the same', () => {
    const shown = overlayLegendAsShown(legend, 'dark')
    expect(shown.rows.map((row) => row.label)).toEqual(legend.rows.map((row) => row.label))
    expect(shown.rows[2].color).toBe(overlayDisplayColor('#000000', 'dark'))
    expect(shown.rows[2].color).not.toBe('#000000')
    expect(shown.rows[0].color).toBe(overlayDisplayColor('#00a000', 'dark'))
    expect(shown.rows[3].color).toBeNull()
    expect(shown.note).toBe(OVERLAY_LEGEND_OVER_NOTE_DARK)
    expect(legend.rows[2].color).toBe('#000000')
  })

  it('keeps black and the darkening note on Dim, where the overlay still multiplies', () => {
    const shown = overlayLegendAsShown(legend, 'dim')
    expect(shown.rows[2].color).toBe('#000000')
    expect(shown.rows[1].color).toBe(overlayDisplayColor('#ff0000', 'dim'))
    expect(shown.note).toBe(OVERLAY_LEGEND_OVER_NOTE)
  })
})
