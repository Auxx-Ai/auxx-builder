import { describe, expect, it } from 'vitest'
import {
  colorMapper,
  isIdentityColors,
  isWhite,
  normalizePictureColors,
  parseHexColor,
  type PdfPictureColors,
  pictureColorsSignature,
  processedAssetKey,
  type Rgb,
  toHexColor,
} from './colors'

const mapped = (colors: PdfPictureColors, rgb: Rgb): Rgb | null => {
  const out: Rgb = [0, 0, 0]
  return colorMapper(colors)(rgb[0], rgb[1], rgb[2], out) ? (out.map(Math.round) as Rgb) : null
}

describe('picture colors', () => {
  it('reads and writes hex colors', () => {
    expect(parseHexColor('#ff8000')).toEqual([255, 128, 0])
    expect(parseHexColor('#f80')).toEqual([255, 136, 0])
    expect(parseHexColor('red')).toBeNull()
    expect(toHexColor([255, 127.6, 0])).toBe('#ff8000')
  })

  it('normalizes: defaults filled in, other modes’ fields and bad rows dropped', () => {
    expect(normalizePictureColors({ mode: 'black-and-white', whiteTransparent: true })).toEqual({
      mode: 'black-and-white',
      threshold: 0.5,
      whiteTransparent: true,
    })
    expect(
      normalizePictureColors({ mode: 'grayscale', color: '#00ff00', whiteTransparent: false }),
    ).toEqual({ mode: 'grayscale', whiteTransparent: false })
    expect(
      normalizePictureColors({
        mode: 'modify',
        rows: [
          { from: 'nope', to: '#000000', tolerance: 0 },
          { from: '#FFFFFF', to: null, tolerance: 400 },
        ],
        whiteTransparent: false,
      }).rows,
    ).toEqual([{ from: '#ffffff', to: null, tolerance: 255 }])
  })

  it('knows when nothing changes', () => {
    expect(isIdentityColors({ mode: 'none', whiteTransparent: false })).toBe(true)
    expect(isIdentityColors({ mode: 'modify', rows: [], whiteTransparent: false })).toBe(true)
    expect(isIdentityColors({ mode: 'none', whiteTransparent: true })).toBe(false)
    expect(isIdentityColors({ mode: 'grayscale', whiteTransparent: false })).toBe(false)
  })

  it('maps grayscale by luminance', () => {
    expect(mapped({ mode: 'grayscale', whiteTransparent: false }, [255, 0, 0])).toEqual([
      76, 76, 76,
    ])
  })

  it('maps black and white at the threshold', () => {
    const colors: PdfPictureColors = {
      mode: 'black-and-white',
      threshold: 0.5,
      whiteTransparent: false,
    }
    expect(mapped(colors, [200, 200, 200])).toEqual([255, 255, 255])
    expect(mapped(colors, [100, 100, 100])).toEqual([0, 0, 0])
  })

  it('colorizes: black becomes the color, white stays white', () => {
    const colors: PdfPictureColors = { mode: 'colorize', color: '#ff0000', whiteTransparent: false }
    expect(mapped(colors, [0, 0, 0])).toEqual([255, 0, 0])
    expect(mapped(colors, [255, 255, 255])).toEqual([255, 255, 255])
  })

  it('modifies by the first matching row; an empty target is No Color', () => {
    const colors: PdfPictureColors = {
      mode: 'modify',
      rows: [
        { from: '#ff0000', to: '#0000ff', tolerance: 10 },
        { from: '#ffffff', to: null, tolerance: 5 },
      ],
      whiteTransparent: false,
    }
    expect(mapped(colors, [250, 5, 5])).toEqual([0, 0, 255])
    expect(mapped(colors, [252, 252, 252])).toBeNull()
    expect(mapped(colors, [240, 240, 240])).toEqual([240, 240, 240])
  })

  it('counts near white as white', () => {
    expect(isWhite(250, 250, 250, 10)).toBe(true)
    expect(isWhite(250, 240, 250, 10)).toBe(false)
  })

  it('keys a processed asset by the asset and the normalized colors', async () => {
    const a = await processedAssetKey('abc', { mode: 'grayscale', whiteTransparent: true })
    const b = await processedAssetKey('abc', {
      mode: 'grayscale',
      color: '#123456',
      whiteTransparent: true,
    })
    const c = await processedAssetKey('abd', { mode: 'grayscale', whiteTransparent: true })
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(pictureColorsSignature({ mode: 'none', whiteTransparent: true })).not.toBe(
      pictureColorsSignature({ mode: 'none', whiteTransparent: false }),
    )
  })
})
