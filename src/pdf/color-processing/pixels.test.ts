import { unzlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  applySoftMask,
  encodePng,
  mapPixels,
  pixelsToSamples,
  type RgbaPixels,
  samplesToPixels,
} from './pixels'

const pixelsOf = (...colors: [number, number, number, number][]): RgbaPixels => ({
  width: colors.length,
  height: 1,
  data: new Uint8ClampedArray(colors.flat()),
})

describe('pixel mapping', () => {
  it('makes near white transparent with a soft edge and keeps dark pixels', () => {
    const result = mapPixels(
      pixelsOf([255, 255, 255, 255], [250, 250, 250, 255], [240, 240, 240, 255], [0, 0, 0, 255]),
      { mode: 'none', whiteTransparent: true },
      10,
    )
    expect(result.data[3]).toBe(0)
    expect(result.data[7]).toBe(0)
    // 15 from white: halfway through the band, half opaque, its color unblended from white.
    expect(result.data[11]).toBe(128)
    expect(result.data[8]).toBe(225)
    expect(Array.from(result.data.subarray(12, 16))).toEqual([0, 0, 0, 255])
  })

  it('keeps white without whiteTransparent', () => {
    const result = mapPixels(pixelsOf([255, 255, 255, 255]), {
      mode: 'grayscale',
      whiteTransparent: false,
    })
    expect(Array.from(result.data)).toEqual([255, 255, 255, 255])
  })

  it('makes No Color transparent', () => {
    const result = mapPixels(pixelsOf([255, 0, 0, 255], [0, 0, 255, 255]), {
      mode: 'modify',
      rows: [{ from: '#ff0000', to: null, tolerance: 0 }],
      whiteTransparent: false,
    })
    expect(result.data[3]).toBe(0)
    expect(Array.from(result.data.subarray(4, 8))).toEqual([0, 0, 255, 255])
  })

  it('colorizes black lines', () => {
    const result = mapPixels(pixelsOf([0, 0, 0, 255]), {
      mode: 'colorize',
      color: '#0000ff',
      whiteTransparent: true,
    })
    expect(Array.from(result.data)).toEqual([0, 0, 255, 255])
  })
})

describe('PDF image samples', () => {
  it('reads 1-bit gray with padded rows', () => {
    // 3 × 2 pixels: rows 101 and 010, each padded to a byte.
    const pixels = samplesToPixels(
      new Uint8Array([0b10100000, 0b01000000]),
      3,
      2,
      { kind: 'gray' },
      1,
    )!
    const grays = Array.from({ length: 6 }, (_, p) => pixels.data[p * 4])
    expect(grays).toEqual([255, 0, 255, 0, 255, 0])
  })

  it('reads an inverted /Decode', () => {
    const pixels = samplesToPixels(new Uint8Array([0]), 1, 1, { kind: 'gray' }, 8, [1, 0])!
    expect(pixels.data[0]).toBe(255)
  })

  it('reads indexed RGB and CMYK', () => {
    const indexed = samplesToPixels(
      new Uint8Array([1]),
      1,
      1,
      { kind: 'indexed', base: 'rgb', hival: 1, lookup: new Uint8Array([0, 0, 0, 10, 20, 30]) },
      8,
    )!
    expect(Array.from(indexed.data)).toEqual([10, 20, 30, 255])
    const cmyk = samplesToPixels(new Uint8Array([0, 255, 255, 0]), 1, 1, { kind: 'cmyk' }, 8)!
    expect(Array.from(cmyk.data)).toEqual([255, 0, 0, 255])
  })

  it('returns null for short data', () => {
    expect(samplesToPixels(new Uint8Array(2), 1, 1, { kind: 'rgb' }, 8)).toBeNull()
  })

  it('multiplies a soft mask in and writes samples with alpha only when needed', () => {
    const pixels = pixelsOf([10, 20, 30, 255], [40, 50, 60, 255])
    expect(pixelsToSamples(pixels).alpha).toBeNull()
    applySoftMask(pixels, new Uint8Array([255, 0]), 2, 1)
    const { rgb, alpha } = pixelsToSamples(pixels)
    expect(Array.from(rgb)).toEqual([10, 20, 30, 40, 50, 60])
    expect(Array.from(alpha!)).toEqual([255, 0])
  })
})

describe('PNG encoding', () => {
  it('writes a PNG whose image data holds the pixels', () => {
    const png = encodePng(pixelsOf([1, 2, 3, 4], [5, 6, 7, 8]))
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const view = new DataView(png.buffer, png.byteOffset)
    expect(view.getUint32(16)).toBe(2)
    expect(view.getUint32(20)).toBe(1)
    const idatLength = view.getUint32(33)
    expect(String.fromCharCode(...png.subarray(37, 41))).toBe('IDAT')
    const raw = unzlibSync(png.subarray(41, 41 + idatLength))
    expect(Array.from(raw)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })
})
