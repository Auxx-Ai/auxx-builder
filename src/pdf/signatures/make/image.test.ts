import { describe, expect, it } from 'vitest'
import { SIGNATURE_IMAGE_MAX_BASE64_CHARS } from '../model'
import {
  base64ToBytes,
  bytesToBase64,
  cleanSignaturePixels,
  fitSignaturePng,
  SIGNATURE_IMAGE_DEFAULT_THRESHOLD,
  SIGNATURE_IMAGE_MAX_HEIGHT,
  SIGNATURE_IMAGE_MAX_WIDTH,
  type SignaturePixels,
  scaleSignaturePixels,
  signatureImageType,
} from './image'

type Rgba = readonly [number, number, number, number]
const WHITE: Rgba = [255, 255, 255, 255]
const BLACK: Rgba = [0, 0, 0, 255]
const BLUE: Rgba = [20, 40, 160, 255]

/** A picture of `paper` with what `paint` returns for a pixel over it. */
function picture(
  width: number,
  height: number,
  paint: (x: number, y: number) => Rgba | null,
  paper: Rgba = WHITE,
): SignaturePixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set(paint(x, y) ?? paper, (y * width + x) * 4)
  return { data, width, height }
}

const pixel = (pixels: SignaturePixels, x: number, y: number) => [
  ...pixels.data.slice((y * pixels.width + x) * 4, (y * pixels.width + x) * 4 + 4),
]

describe('cleanSignaturePixels', () => {
  it('makes the paper transparent and crops to the ink', () => {
    // Ink in x 10..29, y 5..14 of a 60 by 40 picture.
    const source = picture(60, 40, (x, y) => (x >= 10 && x < 30 && y >= 5 && y < 15 ? BLUE : null))
    const cleaned = cleanSignaturePixels(source, SIGNATURE_IMAGE_DEFAULT_THRESHOLD)!
    expect([cleaned.width, cleaned.height]).toEqual([20, 10])
    // The ink keeps its color, fully opaque.
    expect(pixel(cleaned, 0, 0)).toEqual([...BLUE])
    expect(pixel(cleaned, 19, 9)).toEqual([...BLUE])
  })

  it('keeps holes in the ink transparent', () => {
    const source = picture(20, 20, (x, y) =>
      x >= 2 && x < 18 && y >= 2 && y < 18 && !(x >= 8 && x < 12 && y >= 8 && y < 12)
        ? BLACK
        : null,
    )
    const cleaned = cleanSignaturePixels(source, 70)!
    expect([cleaned.width, cleaned.height]).toEqual([16, 16])
    expect(pixel(cleaned, 0, 0)).toEqual([0, 0, 0, 255])
    expect(pixel(cleaned, 7, 7)[3]).toBe(0)
  })

  it('returns null when nothing is darker than the threshold', () => {
    expect(
      cleanSignaturePixels(
        picture(10, 10, () => null),
        70,
      ),
    ).toBeNull()
    // Light gray pencil on white: gone at 70, kept at 95.
    const pencil = picture(10, 10, (x) => (x === 4 ? [210, 210, 210, 255] : null))
    expect(cleanSignaturePixels(pencil, 70)).toBeNull()
    expect(cleanSignaturePixels(pencil, 95)).not.toBeNull()
    expect(
      cleanSignaturePixels({ data: new Uint8ClampedArray(0), width: 0, height: 0 }, 70),
    ).toBeNull()
  })

  it('removes more at a lower threshold: gray paper needs one', () => {
    // A scan with gray paper (lightness 67 %) and black ink.
    const scan = picture(30, 10, (x) => (x >= 10 && x < 20 ? BLACK : null), [170, 170, 170, 255])
    // At 90 the paper is ink too: nothing is cropped.
    expect(cleanSignaturePixels(scan, 90)!.width).toBe(30)
    // At 60 the paper is gone.
    expect(cleanSignaturePixels(scan, 60)!.width).toBe(10)
  })

  it('fades pixels just under the threshold instead of cutting them', () => {
    // Threshold 70 % = 178.5; the soft edge reaches down to 50 % = 127.5.
    const ramp = picture(4, 1, (x) => {
      const gray = [100, 140, 165, 200][x]
      return [gray, gray, gray, 255]
    })
    const cleaned = cleanSignaturePixels(ramp, 70)!
    expect(cleaned.width).toBe(3)
    expect(pixel(cleaned, 0, 0)[3]).toBe(255)
    const middle = pixel(cleaned, 1, 0)[3]
    const edge = pixel(cleaned, 2, 0)[3]
    expect(middle).toBeLessThan(255)
    expect(edge).toBeLessThan(middle)
    expect(edge).toBeGreaterThan(0)
  })

  it('keeps a transparent picture transparent', () => {
    // A PNG that is already ink on nothing: black where transparent, as editors save it.
    const source = picture(
      10,
      10,
      (x, y) => (x >= 3 && x < 6 && y >= 3 && y < 6 ? BLACK : null),
      [0, 0, 0, 0],
    )
    const cleaned = cleanSignaturePixels(source, 70)!
    expect([cleaned.width, cleaned.height]).toEqual([3, 3])
  })

  it('scales a large picture down to the size cap, aspect kept', () => {
    // Ink 1500 by 300: capped by the width.
    const wide = cleanSignaturePixels(
      picture(1600, 400, (x, y) => (x >= 50 && x < 1550 && y >= 50 && y < 350 ? BLACK : null)),
      70,
    )!
    expect([wide.width, wide.height]).toEqual([SIGNATURE_IMAGE_MAX_WIDTH, 120])
    expect(pixel(wide, 300, 60)).toEqual([0, 0, 0, 255])
    // Ink 400 by 800: capped by the height.
    const tall = cleanSignaturePixels(
      picture(400, 800, () => BLACK),
      70,
    )!
    expect([tall.width, tall.height]).toEqual([100, SIGNATURE_IMAGE_MAX_HEIGHT])
  })

  it('does not change the source', () => {
    const source = picture(8, 8, (x) => (x === 3 ? BLACK : null))
    const before = [...source.data]
    cleanSignaturePixels(source, 70)
    expect([...source.data]).toEqual(before)
  })
})

describe('scaleSignaturePixels', () => {
  it('averages alpha, and color by alpha', () => {
    // Left half opaque red, right half transparent (its hidden color is green).
    const source = picture(4, 2, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 255, 0, 0]))
    expect(pixel(scaleSignaturePixels(source, 2, 1), 0, 0)).toEqual([255, 0, 0, 255])
    expect(pixel(scaleSignaturePixels(source, 2, 1), 1, 0)).toEqual([0, 0, 0, 0])
    // One pixel over both halves: red at half alpha, no green.
    expect(pixel(scaleSignaturePixels(source, 1, 1), 0, 0)).toEqual([255, 0, 0, 128])
  })

  it('scales by a ratio that is not whole', () => {
    const source = picture(3, 1, (x) => (x === 1 ? [0, 0, 0, 255] : [0, 0, 0, 0]))
    const scaled = scaleSignaturePixels(source, 2, 1)
    // Each new pixel covers one and a half old ones, a third of that the black one.
    expect(pixel(scaled, 0, 0)[3]).toBe(85)
    expect(pixel(scaled, 1, 0)[3]).toBe(85)
  })
})

describe('base64', () => {
  it('round-trips bytes, also more than one chunk', () => {
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) % 256)
    const text = bytesToBase64(bytes)
    expect(text).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
    expect(base64ToBytes(text)).toEqual(bytes)
    expect(bytesToBase64(new Uint8Array([104, 105]))).toBe('aGk=')
  })

  it('returns null for text that is not base64', () => {
    expect(base64ToBytes('not base64!')).toBeNull()
  })
})

describe('signatureImageType', () => {
  it('knows PNG and JPEG by their first bytes and refuses others', () => {
    expect(
      signatureImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe('image/png')
    expect(signatureImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(signatureImageType(new TextEncoder().encode('%PDF-1.7'))).toBeNull()
    expect(signatureImageType(new TextEncoder().encode('GIF89a'))).toBeNull()
    expect(signatureImageType(new Uint8Array(0))).toBeNull()
  })
})

describe('fitSignaturePng', () => {
  /** An encoder whose "PNG" is `bytesPerPixel` bytes for every pixel. */
  const encoder = (bytesPerPixel: number) => {
    const sizes: [number, number][] = []
    const encode = async (pixels: Readonly<SignaturePixels>) => {
      sizes.push([pixels.width, pixels.height])
      return new Uint8Array(Math.ceil(pixels.width * pixels.height * bytesPerPixel))
    }
    return { encode, sizes }
  }
  const pixels = picture(600, 200, () => BLACK)

  it('keeps a picture whose PNG fits', async () => {
    const { encode, sizes } = encoder(0.1)
    const saved = await fitSignaturePng(pixels, encode)
    expect(saved.pixelWidth).toBe(600)
    expect(saved.pixelHeight).toBe(200)
    expect(base64ToBytes(saved.png)).toHaveLength(12_000)
    expect(sizes).toEqual([[600, 200]])
  })

  it('scales down until the PNG fits the storage cap', async () => {
    // 120,000 bytes at full size: four times the cap.
    const { encode, sizes } = encoder(1)
    const saved = await fitSignaturePng(pixels, encode)
    expect(saved.png.length).toBeLessThanOrEqual(SIGNATURE_IMAGE_MAX_BASE64_CHARS)
    expect(saved.pixelWidth).toBeLessThan(600)
    expect(saved.pixelWidth / saved.pixelHeight).toBeCloseTo(3, 1)
    expect(sizes.length).toBeGreaterThan(1)
    expect(sizes.at(-1)).toEqual([saved.pixelWidth, saved.pixelHeight])
  })

  it('gives up with a readable message when no size fits', async () => {
    const encode = async () => new Uint8Array(100_000)
    await expect(fitSignaturePng(pixels, encode)).rejects.toThrow('small enough')
  })
})
