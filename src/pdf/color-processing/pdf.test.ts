import {
  concatTransformationMatrix,
  decodePDFRawStream,
  drawObject,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  type PDFStream,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { parseContent } from './content-stream'
import { processPdf } from './pdf'
import { encodePng } from './pixels'

const options = {
  whiteTolerance: 10,
  backgroundShare: 0.5,
  decodeJpeg: () => Promise.reject(new Error('no JPEG here')),
}

/** The streams of the first page's XObjects, by resource name. */
async function xObjects(bytes: Uint8Array): Promise<Map<string, PDFStream>> {
  const doc = await PDFDocument.load(bytes)
  const resources = doc.getPage(0).node.Resources()!
  const group = resources.lookup(PDFName.of('XObject'), PDFDict)
  const out = new Map<string, PDFStream>()
  for (const [name, ref] of group.entries())
    out.set(name.decodeText(), doc.context.lookup(ref) as PDFStream)
  return out
}

const opsOf = (stream: PDFStream) =>
  parseContent(decodePDFRawStream(stream as PDFRawStream).decode()).map((i) => i.op)

/** A snapshot-like PDF: one page drawing a source page as a form. */
async function snapshotOf(draw: (source: PDFDocument) => Promise<void> | void) {
  const source = await PDFDocument.create()
  await draw(source)
  const snapshot = await PDFDocument.create()
  const [form] = await snapshot.embedPages([source.getPage(0)])
  snapshot.addPage([100, 100]).drawPage(form)
  return snapshot.save({ useObjectStreams: false })
}

describe('processPdf', () => {
  it('drops the background white inside the embedded page and keeps wipeouts and lines', async () => {
    const bytes = await snapshotOf((source) => {
      const page = source.addPage([100, 100])
      page.drawRectangle({ x: 0, y: 0, width: 100, height: 100, color: rgb(1, 1, 1) })
      page.drawLine({ start: { x: 0, y: 0 }, end: { x: 100, y: 100 }, color: rgb(0, 0, 0) })
      page.drawRectangle({ x: 40, y: 40, width: 10, height: 10, color: rgb(1, 1, 1) })
    })
    const out = await processPdf(bytes, { mode: 'none', whiteTransparent: true }, options)
    const [form] = (await xObjects(out)).values()
    const ops = opsOf(form)
    expect(ops.filter((op) => op === 'f')).toHaveLength(1)
    expect(ops).toContain('n')
    expect(ops).toContain('S')
  })

  it('maps colors in the embedded page', async () => {
    const bytes = await snapshotOf((source) => {
      source
        .addPage([100, 100])
        .drawLine({ start: { x: 0, y: 0 }, end: { x: 100, y: 100 }, color: rgb(0, 0, 0) })
    })
    const out = await processPdf(
      bytes,
      { mode: 'colorize', color: '#ff0000', whiteTransparent: false },
      options,
    )
    const [form] = (await xObjects(out)).values()
    expect(new TextDecoder().decode(decodePDFRawStream(form as PDFRawStream).decode())).toContain(
      '1 0 0 RG',
    )
  })

  it('makes an image’s white pixels transparent with a soft mask', async () => {
    const png = encodePng({
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]),
    })
    const doc = await PDFDocument.create()
    const image = await doc.embedPng(png)
    doc.addPage([100, 100]).drawImage(image, { x: 0, y: 0, width: 100, height: 50 })
    const out = await processPdf(
      await doc.save({ useObjectStreams: false }),
      { mode: 'none', whiteTransparent: true },
      options,
    )
    const loaded = await PDFDocument.load(out)
    const [picture] = (await xObjects(out)).values()
    const mask = loaded.context.lookup(picture.dict.get(PDFName.of('SMask'))) as PDFRawStream
    expect(Array.from(decodePDFRawStream(mask).decode())).toEqual([0, 255])
  })
})

/** A one-page PDF drawing one 2 × 1 RGB image XObject with `entries` over its lower half. */
async function withImage(entries: Record<string, string | number[]>, contents = new Uint8Array(6)) {
  const doc = await PDFDocument.create()
  const image = doc.context.register(
    doc.context.stream(contents, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 2,
      Height: 1,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      ...entries,
    }),
  )
  const page = doc.addPage([100, 100])
  const name = page.node.newXObject('Im', image)
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(100, 0, 0, 50, 0, 0),
    drawObject(name),
    popGraphicsState(),
  )
  return doc.save({ useObjectStreams: false })
}

const WHITE_THEN_BLACK = {
  width: 2,
  height: 1,
  data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]),
}

describe('processPdf with images it cannot decode', () => {
  it('draws a JPEG 2000 image alone through rasterizeImage and embeds the result', async () => {
    const seen: { width: number; height: number; filter: string | undefined }[] = []
    const out = await processPdf(
      await withImage({ Filter: 'JPXDecode' }),
      { mode: 'none', whiteTransparent: true },
      {
        ...options,
        rasterizeImage: async (pdf, width, height) => {
          const alone = await PDFDocument.load(pdf)
          const page = alone.getPage(0)
          const [image] = (await xObjects(pdf)).values()
          expect(page.getSize()).toEqual({ width: 2, height: 1 })
          seen.push({
            width,
            height,
            filter: image.dict.lookup(PDFName.of('Filter'))?.toString(),
          })
          return WHITE_THEN_BLACK
        },
      },
    )
    expect(seen).toEqual([{ width: 2, height: 1, filter: '/JPXDecode' }])
    const loaded = await PDFDocument.load(out)
    const [picture] = (await xObjects(out)).values()
    expect(picture.dict.lookup(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode')
    const mask = loaded.context.lookup(picture.dict.get(PDFName.of('SMask'))) as PDFRawStream
    expect(Array.from(decodePDFRawStream(mask).decode())).toEqual([0, 255])
  })

  it('draws an image with a /Mask through rasterizeImage, the mask copied along', async () => {
    let maskCopied = false
    await processPdf(
      await withImage({ Mask: [0, 10, 0, 10, 0, 10] }),
      { mode: 'none', whiteTransparent: true },
      {
        ...options,
        rasterizeImage: async (pdf) => {
          const [image] = (await xObjects(pdf)).values()
          maskCopied = image.dict.has(PDFName.of('Mask'))
          return WHITE_THEN_BLACK
        },
      },
    )
    expect(maskCopied).toBe(true)
  })

  it('keeps such an image as it is without rasterizeImage or when it fails', async () => {
    const bytes = await withImage({ Filter: 'JBIG2Decode' })
    for (const rasterizeImage of [undefined, () => Promise.reject(new Error('no PDFium'))]) {
      const out = await processPdf(
        bytes,
        { mode: 'none', whiteTransparent: true },
        { ...options, ...(rasterizeImage ? { rasterizeImage } : {}) },
      )
      const [picture] = (await xObjects(out)).values()
      expect(picture.dict.lookup(PDFName.of('Filter'))?.toString()).toBe('/JBIG2Decode')
    }
  })
})
