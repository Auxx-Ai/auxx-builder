/**
 * The header an image type is read from: format, pixel size and stated density of tiny synthetic
 * files; null for TIFF and anything unread.
 */
import { describe, expect, it } from 'vitest'
import { readImageHeader } from './image-header'
import { gifBytes, jpegBytes, pngBytes } from './image-header.fixture'

describe('readImageHeader', () => {
  it('reads a PNG with and without pHYs', () => {
    expect(readImageHeader(pngBytes(640, 480))).toEqual({
      format: 'png',
      pixelWidth: 640,
      pixelHeight: 480,
    })
    // 11,811 pixels per metre is 300 dpi.
    const header = readImageHeader(pngBytes(640, 480, 11811))
    expect(header?.dpi).toBeCloseTo(300, 0)
  })

  it('reads a JPEG frame size and its JFIF density', () => {
    expect(readImageHeader(jpegBytes(1200, 800))).toEqual({
      format: 'jpeg',
      pixelWidth: 1200,
      pixelHeight: 800,
    })
    expect(readImageHeader(jpegBytes(1200, 800, 150))?.dpi).toBe(150)
  })

  it('reads a GIF screen size', () => {
    expect(readImageHeader(gifBytes(33, 17))).toEqual({
      format: 'gif',
      pixelWidth: 33,
      pixelHeight: 17,
    })
  })

  it('reads nothing of a TIFF, a non-image or a cut-short header', () => {
    expect(readImageHeader(new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0, 0, 0, 0]))).toBeNull()
    expect(readImageHeader(new TextEncoder().encode('hello'))).toBeNull()
    expect(readImageHeader(pngBytes(640, 480).subarray(0, 20))).toBeNull()
  })
})
