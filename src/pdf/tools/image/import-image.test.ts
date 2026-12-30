import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { PDF_IMAGE } from '../../../config/pdf-policy'
import { jpegOrientation } from '../../../platform/image-metadata'
import { defaultMarkupStyle } from '../../model/markup'
import { imagePixelSize } from './image-file'
import { imageDraft } from './image-tool'
import { tiffBytes } from '../../../images/tiff.fixture'
import { imageFileType, imageStatesAlpha, looksLikeImageFile, svgSizeMm } from './image-type'
import {
  HEIC_MESSAGE,
  importImageFile,
  NOT_AN_IMAGE_MESSAGE,
  storeImageFile,
  TIFF_MESSAGE,
} from './import-image'
import {
  avifFile,
  bmpHeader,
  flatPng,
  ftypBox,
  gifFile,
  memoryAssetPort,
  orientedJpeg,
  pixelAt,
  pngFile,
  sharpImageCodec,
  svgFile,
  uprightJpeg,
  webpFile,
} from './test-fixtures'

const imported = async (bytes: Uint8Array, name = 'file') => {
  const result = await importImageFile(bytes, name, sharpImageCodec)
  if (result.status !== 'ok') throw new Error(result.message)
  return result.image
}

describe('plan gap 5: a JPEG with an EXIF orientation', () => {
  it('reproduces: the header and pdf-lib read the stored size, not the shown one', async () => {
    const photo = await orientedJpeg()
    expect(jpegOrientation(photo)).toBe(6)
    // What the image markup saved before PIM-1: the frame header, landscape.
    expect(imagePixelSize(photo)).toMatchObject({ pixelWidth: 120, pixelHeight: 80 })
    // What Export embedded: the stored pixels, never turned. (A browser decodes it 80 × 120.)
    const embedded = await (await PDFDocument.create()).embedJpg(photo)
    expect([embedded.width, embedded.height]).toEqual([120, 80])
  })

  it('stores the photo upright, with the shown pixel size and no orientation left', async () => {
    const image = await imported(await orientedJpeg())
    expect(image).toMatchObject({ mediaType: 'image/jpeg', pixelWidth: 80, pixelHeight: 120 })
    expect(imagePixelSize(image.bytes)).toMatchObject({ pixelWidth: 80, pixelHeight: 120 })
    expect(jpegOrientation(image.bytes) ?? 1).toBe(1)
    expect(image.sizeMm.heightMm).toBeGreaterThan(image.sizeMm.widthMm)
    // The stored left half (red) is the shown top half.
    const [topRed, , topBlue] = await pixelAt(image.bytes, 40, 20)
    const [bottomRed, , bottomBlue] = await pixelAt(image.bytes, 40, 100)
    expect(topRed).toBeGreaterThan(200)
    expect(topBlue).toBeLessThan(60)
    expect(bottomBlue).toBeGreaterThan(200)
    expect(bottomRed).toBeLessThan(60)
  })

  it('turns every orientation that is not upright', async () => {
    expect(await imported(await orientedJpeg(3))).toMatchObject({
      pixelWidth: 120,
      pixelHeight: 80,
    })
    expect(jpegOrientation((await imported(await orientedJpeg(3))).bytes) ?? 1).toBe(1)
    expect(await imported(await orientedJpeg(8))).toMatchObject({
      pixelWidth: 80,
      pixelHeight: 120,
    })
  })
})

describe('image types', () => {
  it('tells each format from its bytes', async () => {
    expect(imageFileType(await pngFile())).toBe('png')
    expect(imageFileType(await uprightJpeg())).toBe('jpeg')
    expect(imageFileType(await webpFile(false))).toBe('webp')
    expect(imageFileType(gifFile(false))).toBe('gif')
    expect(imageFileType(await avifFile())).toBe('avif')
    expect(imageFileType(bmpHeader())).toBe('bmp')
    expect(imageFileType(ftypBox('heic', 'mif1', 'heic'))).toBe('heic')
    expect(imageFileType(ftypBox('mif1', 'mif1', 'avif'))).toBe('avif')
    expect(imageFileType(ftypBox('isom', 'isom', 'mp41'))).toBeNull()
    expect(imageFileType(svgFile('width="10" height="10"'))).toBe('svg')
    expect(imageFileType(new Uint8Array([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]))).toBe('tiff')
    expect(imageFileType(new TextEncoder().encode('%PDF-1.7'))).toBeNull()
    expect(imageFileType(new TextEncoder().encode('<html><body>svg</body></html>'))).toBeNull()
    expect(imageFileType(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('reads the transparency a converted format states', async () => {
    expect(imageStatesAlpha(await webpFile(true), 'webp')).toBe(true)
    expect(imageStatesAlpha(await webpFile(false), 'webp')).toBe(false)
    expect(imageStatesAlpha(gifFile(true), 'gif')).toBe(true)
    expect(imageStatesAlpha(gifFile(false), 'gif')).toBe(false)
    expect(imageStatesAlpha(await avifFile(), 'avif')).toBe(false)
    expect(imageStatesAlpha(bmpHeader(), 'bmp')).toBe(false)
  })

  it('takes a dropped file for an image by its type or name', () => {
    expect(looksLikeImageFile({ name: 'a.bin', type: 'image/webp' })).toBe(true)
    expect(looksLikeImageFile({ name: 'IMG_1.HEIC', type: '' })).toBe(true)
    expect(looksLikeImageFile({ name: 'plan.pdf', type: 'application/pdf' })).toBe(false)
  })

  it('reads the size an SVG states', () => {
    expect(svgSizeMm(svgFile('width="2in" height="1in"'))).toEqual({
      widthMm: 50.8,
      heightMm: 25.4,
    })
    expect(svgSizeMm(svgFile('width="100mm" height="5cm"'))).toEqual({ widthMm: 100, heightMm: 50 })
    const fromBox = svgSizeMm(svgFile('viewBox="0 0 192 96"'))
    expect(fromBox.widthMm).toBeCloseTo(50.8)
    expect(fromBox.heightMm).toBeCloseTo(25.4)
    // One side stated: the other follows the view box.
    expect(svgSizeMm(svgFile('width="40mm" viewBox="0 0 200 100"'))).toEqual({
      widthMm: 40,
      heightMm: 20,
    })
    expect(svgSizeMm(svgFile('width="100%"')).widthMm).toBeCloseTo((300 / 96) * 25.4)
  })
})

describe('importImageFile', () => {
  it('keeps a PNG and an upright JPEG byte for byte', async () => {
    const png = await pngFile()
    const jpeg = await uprightJpeg()
    expect((await imported(png)).bytes).toBe(png)
    expect((await imported(jpeg)).bytes).toBe(jpeg)
    expect(await imported(jpeg)).toMatchObject({
      mediaType: 'image/jpeg',
      pixelWidth: 120,
      pixelHeight: 80,
      sourceType: 'jpeg',
    })
  })

  it('converts other formats: a PNG with transparency, else a JPEG', async () => {
    expect(await imported(await webpFile(false))).toMatchObject({
      mediaType: 'image/jpeg',
      pixelWidth: 40,
      pixelHeight: 20,
      sourceType: 'webp',
    })
    const transparent = await imported(await webpFile(true))
    expect(transparent.mediaType).toBe('image/png')
    expect((await pixelAt(transparent.bytes, 5, 5))[3]).toBeLessThan(255)
    expect((await imported(gifFile(true))).mediaType).toBe('image/png')
    expect((await imported(gifFile(false))).mediaType).toBe('image/jpeg')
    expect(await imported(await avifFile())).toMatchObject({
      mediaType: 'image/jpeg',
      pixelWidth: 32,
      pixelHeight: 16,
    })
    for (const image of [await imported(await webpFile(false)), transparent])
      expect(imagePixelSize(image.bytes)).toMatchObject({ pixelWidth: 40, pixelHeight: 20 })
  })

  it('draws an SVG at 300 dpi of its stated size', async () => {
    const image = await imported(svgFile('width="2in" height="1in" viewBox="0 0 20 10"'))
    expect(image).toMatchObject({
      mediaType: 'image/png',
      pixelWidth: 2 * PDF_IMAGE.svgDpi,
      pixelHeight: PDF_IMAGE.svgDpi,
      sizeMm: { widthMm: 50.8, heightMm: 25.4 },
    })
    expect(imagePixelSize(image.bytes)).toMatchObject({ pixelWidth: 600, pixelHeight: 300 })
  })

  it('places at the density the file states, else at 96 dpi', async () => {
    const scan = await imported(await pngFile(600, 300, 300))
    expect(scan.sizeMm.widthMm).toBeCloseTo(50.8, 1)
    expect(scan.sizeMm.heightMm).toBeCloseTo(25.4, 1)
    const photo = await imported(await uprightJpeg(300, 150, 150))
    expect(photo.sizeMm.widthMm).toBeCloseTo(50.8, 1)
    const plain = await imported(await flatPng(96, 48))
    expect(plain.sizeMm).toEqual({ widthMm: 25.4, heightMm: 12.7 })
    // A turned photo's paper size is that of the shown picture.
    const turned = await imported(await orientedJpeg())
    expect(turned.sizeMm.widthMm / turned.sizeMm.heightMm).toBeCloseTo(80 / 120)
  })

  it('makes an image above the pixel limit smaller and says from what', async () => {
    const wide = PDF_IMAGE.maxSidePx + 808
    const result = await storeImageFile(
      memoryAssetPort(),
      await flatPng(wide, 90),
      'scan.png',
      sharpImageCodec,
    )
    if (result.status !== 'ok') throw new Error(result.message)
    expect(result.image).toMatchObject({
      mediaType: 'image/png',
      pixelWidth: PDF_IMAGE.maxSidePx,
      pixelHeight: 82,
    })
    // The paper size stays the original's.
    expect(result.image.sizeMm?.widthMm).toBeCloseTo((wide / 96) * 25.4)
    expect(result.notice).toBe('scan.png: made smaller, from 9,000 × 90 px to 8,192 × 82 px.')
    const kept = await storeImageFile(memoryAssetPort(), await pngFile(), 'a.png', sharpImageCodec)
    expect(kept).toMatchObject({ status: 'ok', notice: null })
  })

  it('converts a TIFF to a PNG placed at the density it states', async () => {
    const result = await importImageFile(tiffBytes(200, 100, 200), 'logo.tif', sharpImageCodec)
    if (result.status !== 'ok') throw new Error(result.message)
    expect(result.image).toMatchObject({
      mediaType: 'image/png',
      sourceType: 'tiff',
      pixelWidth: 200,
      pixelHeight: 100,
    })
    expect(imageFileType(result.image.bytes)).toBe('png')
    expect(result.image.sizeMm.widthMm).toBeCloseTo(25.4, 1)
  })

  it('refuses what it cannot read, by name', async () => {
    const refusal = async (bytes: Uint8Array, name: string) => {
      const result = await importImageFile(bytes, name, sharpImageCodec)
      return result.status === 'refused' ? result.message : null
    }
    expect(await refusal(new Uint8Array([1, 2, 3]), 'notes.txt')).toBe(
      `notes.txt: ${NOT_AN_IMAGE_MESSAGE}`,
    )
    expect(await refusal(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a]), 'scan.tif')).toBe(
      `scan.tif: ${TIFF_MESSAGE}`,
    )
    // A HEIC the decoder cannot read (every browser but Safari).
    expect(await refusal(ftypBox('heic', 'mif1', 'heic'), 'IMG_1.HEIC')).toBe(
      `IMG_1.HEIC: ${HEIC_MESSAGE}`,
    )
    expect(await refusal(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), '')).toBe(
      'The image could not be read.',
    )
  })

  it('stores the bytes with their media type and hands the tool its paper size', async () => {
    const port = memoryAssetPort()
    const stored = await storeImageFile(port, await orientedJpeg(), 'photo.jpg', sharpImageCodec)
    if (stored.status !== 'ok') throw new Error(stored.message)
    expect(port.stored.get(stored.image.assetId)?.mime).toBe('image/jpeg')
    expect(stored.image).toMatchObject({ pixelWidth: 80, pixelHeight: 120 })
    expect(stored.image.sizeMm?.widthMm).toBeCloseTo((80 / 96) * 25.4)
  })

  it('keeps the file name for the markup (PIA-4, PIA08)', async () => {
    const stored = await storeImageFile(
      memoryAssetPort(),
      await orientedJpeg(),
      '/Users/ann/Arrowhead/IMG_0412.HEIC',
      sharpImageCodec,
    )
    if (stored.status !== 'ok') throw new Error(stored.message)
    expect(stored.image.fileName).toBe('IMG_0412.HEIC')
    const draft = imageDraft({ image: stored.image, style: defaultMarkupStyle('image') }, 'p', {
      center: { x: 0, y: 0 },
      widthMm: 10,
      heightMm: 10,
      rotationDeg: 0,
    })
    expect(draft.geometry).toMatchObject({ fileName: 'IMG_0412.HEIC' })
  })
})
