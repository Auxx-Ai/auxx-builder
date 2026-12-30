import { describe, expect, it } from 'vitest'
import type { PdfFillArt, PdfStrokeArt } from '../model'
import { artAspect, markPreview, roundArt, vectorArtNumbers, vectorArtSvgPath } from './art'

const stroke: PdfStrokeArt = {
  paint: 'stroke',
  width: 200,
  height: 100,
  strokeWidth: 4,
  paths: [
    [2, 2, 100, 98, 198, 2],
    [50, 50, 50, 50],
  ],
}

// A square with a square hole, and a triangle.
const fill: PdfFillArt = {
  paint: 'fill',
  width: 150,
  height: 100,
  shapes: [
    [
      [0, 0, 100, 0, 100, 100, 0, 100],
      [25, 25, 25, 75, 75, 75, 75, 25],
    ],
    [[110, 0, 150, 0, 130, 40.555]],
  ],
}

describe('signature art helpers', () => {
  it('rounds to two decimals', () => {
    expect(roundArt(1.23456)).toBe(1.23)
    expect(roundArt(99.995)).toBe(100)
  })

  it('gives the aspect of art', () => {
    expect(artAspect(stroke)).toBe(2)
  })

  it('counts the coordinates of art', () => {
    expect(vectorArtNumbers(stroke)).toBe(10)
    expect(vectorArtNumbers(fill)).toBe(22)
  })

  it('writes stroke art as open polylines with y down', () => {
    expect(vectorArtSvgPath(stroke)).toBe('M2 98L100 2L198 98M50 50L50 50')
  })

  it('writes fill art as closed subpaths with y down', () => {
    expect(vectorArtSvgPath(fill)).toBe(
      'M0 100L100 100L100 0L0 0ZM25 75L25 25L75 25L75 75ZM110 100L150 100L130 59.45Z',
    )
  })

  it('previews a vector mark as a path in its box', () => {
    expect(markPreview({ kind: 'typed', art: fill, fontId: 'caveat', text: 'A' })).toEqual({
      kind: 'vector',
      art: fill,
      d: vectorArtSvgPath(fill),
      viewBox: '0 0 150 100',
    })
  })

  it('previews an image mark as a data URL', () => {
    expect(markPreview({ kind: 'image', png: 'AAAA', pixelWidth: 30, pixelHeight: 10 })).toEqual({
      kind: 'image',
      dataUrl: 'data:image/png;base64,AAAA',
      pixelWidth: 30,
      pixelHeight: 10,
    })
  })
})
