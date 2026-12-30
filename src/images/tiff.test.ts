import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { decodeTiff, tiffToPng } from './tiff'

const W = 37
const H = 23

/** A gradient with an alpha ramp, so rows, columns and channels all differ. */
function pixels(channels: 3 | 4): Buffer {
  const out = Buffer.alloc(W * H * channels)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * channels
      out[o] = (x * 7) & 255
      out[o + 1] = (y * 11) & 255
      out[o + 2] = (x * y) & 255
      if (channels === 4) out[o + 3] = 255 - (x + y) * 3
    }
  return out
}

type TiffOptions = NonNullable<Parameters<sharp.Sharp['tiff']>[0]>

async function tiffOf(channels: 3 | 4, options: TiffOptions): Promise<Uint8Array> {
  const raw = { width: W, height: H, channels }
  return new Uint8Array(await sharp(pixels(channels), { raw }).tiff(options).toBuffer())
}

/** The RGBA pixels sharp reads from `bytes`. */
async function rgbaOf(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await sharp(bytes).ensureAlpha().raw().toBuffer())
}

describe('TIFF to PNG', () => {
  it.each<[string, 3 | 4, TiffOptions]>([
    ['uncompressed RGB', 3, { compression: 'none' }],
    ['LZW RGB with the horizontal predictor', 3, { compression: 'lzw', predictor: 'horizontal' }],
    ['Deflate RGBA', 4, { compression: 'deflate', predictor: 'none' }],
    ['PackBits RGBA', 4, { compression: 'packbits' }],
    ['tiled LZW RGB', 3, { compression: 'lzw', tile: true, tileWidth: 16, tileHeight: 16 }],
  ])('reads %s as sharp does', async (_name, channels, options) => {
    const tiff = await tiffOf(channels, options)
    const expected = await rgbaOf(tiff)
    expect(decodeTiff(tiff)).toMatchObject({ width: W, height: H, rgba: expected })
    // The PNG holds the same pixels.
    const png = tiffToPng(tiff)!
    expect(await rgbaOf(png)).toEqual(expected)
  })

  it("keeps the TIFF's stated density in the PNG", async () => {
    const tiff = await tiffOf(3, { compression: 'none', xres: 300 / 25.4, yres: 300 / 25.4 })
    const meta = await sharp(tiffToPng(tiff)!).metadata()
    expect(meta.density).toBeCloseTo(300, 0)
  })

  it('reads 8-bit gray', async () => {
    const gray = Buffer.from(Array.from({ length: W * H }, (_, i) => i & 255))
    const tiff = new Uint8Array(
      await sharp(gray, { raw: { width: W, height: H, channels: 1 } })
        .toColourspace('b-w')
        .tiff({ compression: 'lzw' })
        .toBuffer(),
    )
    const image = decodeTiff(tiff)!
    expect(image.rgba.subarray(4 * 5, 4 * 6)).toEqual(new Uint8Array([5, 5, 5, 255]))
  })

  it('refuses what is not a TIFF it can read', async () => {
    expect(
      tiffToPng(new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0xff, 0xff, 0xff, 0xff])),
    ).toBeUndefined()
    const jpegInTiff = await tiffOf(3, { compression: 'jpeg' })
    expect(tiffToPng(jpegInTiff)).toBeUndefined()
  })
})
