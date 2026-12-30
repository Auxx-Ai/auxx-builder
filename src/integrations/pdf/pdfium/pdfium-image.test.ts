/**
 * An image drawn alone by PDFium for the color modes (`./pdfium-image.ts`): one pixel per sample,
 * its `/Mask` applied as transparency.
 */
import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { renderPdfiumImagePage } from './pdfium-image'
import { loadPdfiumInNode } from './pdfium-node'

/** A 2 × 1 page drawing a white then red raw RGB image with `entries` over its box. */
async function imagePage(entries: Record<string, number[]> = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const image = doc.context.register(
    doc.context.stream(new Uint8Array([255, 255, 255, 255, 0, 0]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 2,
      Height: 1,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      ...entries,
    }),
  )
  const page = doc.addPage([2, 1])
  const name = page.node.newXObject('Im', image)
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(2, 0, 0, 1, 0, 0),
    drawObject(name),
    popGraphicsState(),
  )
  return doc.save({ useObjectStreams: false })
}

describe('renderPdfiumImagePage', () => {
  it('gives each sample as one RGBA pixel', async () => {
    const M = await loadPdfiumInNode()
    const pixels = renderPdfiumImagePage(M, await imagePage(), 2, 1)
    expect(pixels.width).toBe(2)
    expect(Array.from(pixels.data)).toEqual([255, 255, 255, 255, 255, 0, 0, 255])
  })

  it('applies a color-key /Mask as transparency', async () => {
    const M = await loadPdfiumInNode()
    const pixels = renderPdfiumImagePage(M, await imagePage({ Mask: [250, 255, 0, 5, 0, 5] }), 2, 1)
    expect(pixels.data[3]).toBe(255)
    expect(pixels.data[7]).toBe(0)
  })
})
