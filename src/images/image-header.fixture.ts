/**
 * Tiny synthetic image files for header tests (only the bytes a header reader looks at; no pixel
 * data, CRCs zero). Test-only.
 */
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const be16 = (n: number) => [(n >>> 8) & 255, n & 255]
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))

const chunk = (type: string, data: number[]) => [
  ...be32(data.length),
  ...ascii(type),
  ...data,
  0,
  0,
  0,
  0,
]

/** A PNG header: IHDR, an optional `pHYs` (pixels per metre, both axes), IEND. */
export function pngBytes(width: number, height: number, perMetre?: number): Uint8Array {
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk('IHDR', [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
    ...(perMetre !== undefined ? chunk('pHYs', [...be32(perMetre), ...be32(perMetre), 1]) : []),
    ...chunk('IEND', []),
  ])
}

/** A JPEG header: SOI, an optional JFIF APP0 (dots per inch), SOF0, EOI. */
export function jpegBytes(width: number, height: number, dpi?: number): Uint8Array {
  const app0 =
    dpi !== undefined
      ? [0xff, 0xe0, ...be16(16), ...ascii('JFIF'), 0, 1, 1, 1, ...be16(dpi), ...be16(dpi), 0, 0]
      : []
  const sof = [0xff, 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3]
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, ...new Array(9).fill(0), 0xff, 0xd9])
}

/** A GIF header: signature and logical screen size. */
export function gifBytes(width: number, height: number): Uint8Array {
  return new Uint8Array([
    ...ascii('GIF89a'),
    width & 255,
    width >> 8,
    height & 255,
    height >> 8,
    0,
    0,
    0,
  ])
}
