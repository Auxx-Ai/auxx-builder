/**
 * A small uncompressed RGB TIFF for tests (little endian, one strip): pixel (x, y) is
 * (x, y, 128), at `dpi` dots per inch when given.
 */
export function tiffBytes(width: number, height: number, dpi?: number): Uint8Array {
  const entries: [tag: number, type: number, value: number][] = [
    [256, 3, width],
    [257, 3, height],
    [258, 3, 8], // one value (8) for all samples
    [259, 3, 1],
    [262, 3, 2],
    [273, 4, 0], // strip offset, set below
    [277, 3, 3],
    [278, 3, height],
    [279, 4, width * height * 3],
    ...(dpi
      ? ([
          [282, 5, 0],
          [283, 5, 0],
          [296, 3, 2],
        ] as [number, number, number][])
      : []),
  ]
  const ifdAt = 8
  const ifdSize = 2 + entries.length * 12 + 4
  const rationalAt = ifdAt + ifdSize
  const dataAt = rationalAt + (dpi ? 16 : 0)
  const out = new Uint8Array(dataAt + width * height * 3)
  const view = new DataView(out.buffer)
  out.set([0x49, 0x49, 0x2a, 0x00])
  view.setUint32(4, ifdAt, true)
  view.setUint16(ifdAt, entries.length, true)
  entries.forEach(([tag, type, value], i) => {
    const e = ifdAt + 2 + i * 12
    view.setUint16(e, tag, true)
    view.setUint16(e + 2, type, true)
    view.setUint32(e + 4, 1, true)
    if (tag === 273) view.setUint32(e + 8, dataAt, true)
    else if (type === 5) view.setUint32(e + 8, rationalAt + (tag === 282 ? 0 : 8), true)
    else if (type === 3) view.setUint16(e + 8, value, true)
    else view.setUint32(e + 8, value, true)
  })
  if (dpi)
    for (const at of [rationalAt, rationalAt + 8]) {
      view.setUint32(at, dpi, true)
      view.setUint32(at + 4, 1, true)
    }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) out.set([x, y, 128], dataAt + (y * width + x) * 3)
  return out
}
