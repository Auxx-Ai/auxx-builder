/**
 * A one-page PDF through the color modes, with pdf-lib: the page's content and every form XObject
 * it draws, nested (a snapshot is a page drawing its source page as a form), rewritten by
 * `./content-stream`; every image XObject drawn decoded, mapped by `./pixels` and embedded again
 * with an `/SMask` when any pixel became transparent.
 *
 * An image read here (raw or Flate samples in a known space, or a JPEG through `decodeJpeg`) with
 * at most an 8-bit soft mask of its size is decoded here. Any other (JPEG 2000, CCITT, a `/Mask`, a
 * soft mask of another size, a color space not known here; `PSA-4` item 1) is drawn alone by
 * `rasterizeImage` at its own resolution, its masks applied, and kept as it is without one.
 */
import { zlibSync } from 'fflate'
import {
  concatTransformationMatrix,
  decodePDFRawStream,
  drawObject,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFObjectCopier,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib'
import { colorMapper, mapsColors, type PdfPictureColors } from './colors'
import {
  type ColorSpaceKind,
  type ContentState,
  initialContentState,
  type Matrix,
  multiplyMatrix,
  rewriteContent,
} from './content-stream'
import {
  applySoftMask,
  type ImageSampleSpace,
  mapPixels,
  pixelsToSamples,
  type RgbaPixels,
  samplesToPixels,
} from './pixels'

/** Decodes a JPEG (an image XObject's `/DCTDecode` stream) to pixels. */
export type JpegDecoder = (bytes: Uint8Array) => Promise<RgbaPixels>

/**
 * Draws an image this module cannot decode: `pdf` is a one-page PDF whose page, `width` by
 * `height` points, draws only that image over its whole box (`imageAlonePdf`); the pixels are that
 * page at one pixel per point on a transparent background. PDFium in the app
 * (`rasterizeBrowserImage`).
 */
export type PdfImageRasterizer = (
  pdf: Uint8Array,
  width: number,
  height: number,
) => Promise<RgbaPixels>

export interface PdfColorOptions {
  whiteTolerance: number
  backgroundShare: number
  decodeJpeg: JpegDecoder
  /** Without it, an image not decoded here is kept as it is. */
  rasterizeImage?: PdfImageRasterizer
}

const N = (name: string) => PDFName.of(name)

/** A stream's decoded bytes; null when it cannot be decoded here. */
function streamBytes(stream: PDFObject | undefined): Uint8Array | null {
  try {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode()
  } catch {
    /* an unsupported filter */
  }
  return null
}

const filterNames = (dict: PDFDict): string[] => {
  const filter = dict.lookup(N('Filter'))
  if (filter instanceof PDFName) return [filter.decodeText()]
  if (filter instanceof PDFArray)
    return filter.asArray().map((f) => (f instanceof PDFName ? f.decodeText() : ''))
  return []
}

const numberOf = (dict: PDFDict, key: string): number | null => {
  const value = dict.lookup(N(key))
  return value instanceof PDFNumber ? value.asNumber() : null
}

const numbersOf = (value: PDFObject | undefined): number[] | null => {
  if (!(value instanceof PDFArray)) return null
  const out: number[] = []
  for (const item of value.asArray()) {
    if (!(item instanceof PDFNumber)) return null
    out.push(item.asNumber())
  }
  return out
}

/** A color space object's kind (device, ICC-based by `/N`, calibrated); null for any other. */
function spaceKind(doc: PDFDocument, value: PDFObject | undefined): ColorSpaceKind | null {
  const space = value instanceof PDFRef ? doc.context.lookup(value) : value
  if (space instanceof PDFName) {
    const name = space.decodeText()
    if (name === 'DeviceGray' || name === 'CalGray' || name === 'G') return 'gray'
    if (name === 'DeviceRGB' || name === 'CalRGB' || name === 'RGB') return 'rgb'
    if (name === 'DeviceCMYK' || name === 'CMYK') return 'cmyk'
    return null
  }
  if (!(space instanceof PDFArray) || space.size() === 0) return null
  const family = space.lookup(0)
  if (!(family instanceof PDFName)) return null
  switch (family.decodeText()) {
    case 'CalGray':
      return 'gray'
    case 'CalRGB':
      return 'rgb'
    case 'ICCBased': {
      const profile = space.lookup(1)
      const n = profile instanceof PDFStream ? numberOf(profile.dict, 'N') : null
      return n === 1 ? 'gray' : n === 3 ? 'rgb' : n === 4 ? 'cmyk' : null
    }
    default:
      return null
  }
}

/** An image XObject's sample space, `/Indexed` over a known base included; null for others. */
function imageSpace(doc: PDFDocument, value: PDFObject | undefined): ImageSampleSpace | null {
  const kind = spaceKind(doc, value)
  if (kind) return { kind }
  const space = value instanceof PDFRef ? doc.context.lookup(value) : value
  if (!(space instanceof PDFArray) || space.size() !== 4) return null
  const family = space.lookup(0)
  if (!(family instanceof PDFName) || family.decodeText() !== 'Indexed') return null
  const base = spaceKind(doc, space.get(1))
  const hival = space.lookup(2)
  const table = space.lookup(3)
  if (!base || !(hival instanceof PDFNumber)) return null
  const lookup =
    table instanceof PDFString || table instanceof PDFHexString
      ? table.asBytes()
      : table instanceof PDFStream
        ? streamBytes(table)
        : null
  return lookup ? { kind: 'indexed', base, hival: hival.asNumber(), lookup } : null
}

const pageBoxOf = (doc: PDFDocument): [number, number, number, number] => {
  const { x, y, width, height } = doc.getPage(0).getCropBox()
  return [x, y, x + width, y + height]
}

/** `stream` with new decoded contents, Flate-compressed, its other keys kept. */
function replacedStream(doc: PDFDocument, stream: PDFStream, contents: Uint8Array): PDFRawStream {
  const dict = stream.dict.clone(doc.context)
  dict.delete(N('DecodeParms'))
  dict.set(N('Filter'), N('FlateDecode'))
  return PDFRawStream.of(dict, zlibSync(contents))
}

/**
 * The PDF `bytes` (its first page) through `colors`, as new PDF bytes. Throws when the bytes are
 * not a PDF pdf-lib can read.
 */
export async function processPdf(
  bytes: Uint8Array,
  colors: PdfPictureColors,
  options: PdfColorOptions,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
  })
  const page = doc.getPage(0)
  const shared = { painted: false }
  const map = colorMapper(colors)
  const base = {
    map,
    mapsColors: mapsColors(colors),
    whiteTransparent: colors.whiteTransparent,
    whiteTolerance: options.whiteTolerance,
    pageBox: pageBoxOf(doc),
    backgroundShare: options.backgroundShare,
    shared,
  }
  const visitedForms = new Set<string>()
  const images = new Map<string, PDFRef>()

  const rewrite = (
    contents: Uint8Array,
    resources: PDFDict | undefined,
    state: ContentState,
  ): Uint8Array | null => {
    const entry = (category: string, name: string) => {
      const group = resources?.lookup(N(category))
      return group instanceof PDFDict ? group.get(N(name)) : undefined
    }
    return rewriteContent(
      contents,
      {
        ...base,
        colorSpace: (name) => spaceKind(doc, entry('ColorSpace', name)),
        xObject: (name, at) => {
          const ref = entry('XObject', name)
          if (!(ref instanceof PDFRef)) return null
          const object = doc.context.lookup(ref)
          if (!(object instanceof PDFStream)) return null
          const subtype = object.dict.lookup(N('Subtype'))
          if (subtype === N('Image')) {
            if (object.dict.lookup(N('ImageMask'))?.toString() === 'true') return 'image-mask'
            images.set(ref.toString(), ref)
            return 'image'
          }
          if (subtype !== N('Form')) return null
          if (visitedForms.has(ref.toString())) return 'form'
          visitedForms.add(ref.toString())
          const formContents = streamBytes(object)
          if (!formContents) return 'form'
          const matrix = numbersOf(object.dict.lookup(N('Matrix')))
          const ctm = matrix?.length === 6 ? multiplyMatrix(matrix as Matrix, at.ctm) : [...at.ctm]
          const formResources = object.dict.lookup(N('Resources'))
          const next = rewrite(
            formContents,
            formResources instanceof PDFDict ? formResources : resources,
            { ...at, ctm: ctm as Matrix, fill: { ...at.fill }, stroke: { ...at.stroke } },
          )
          if (next) doc.context.assign(ref, replacedStream(doc, object, next))
          return 'form'
        },
      },
      state,
    )
  }

  // The page's content: one stream or several, read as one.
  const contentsEntry = page.node.get(N('Contents'))
  const contentsObject = contentsEntry ? doc.context.lookup(contentsEntry) : undefined
  const parts =
    contentsObject instanceof PDFArray
      ? contentsObject.asArray()
      : contentsObject
        ? [contentsEntry!]
        : []
  const chunks: Uint8Array[] = []
  for (const part of parts) {
    const decoded = streamBytes(part instanceof PDFRef ? doc.context.lookup(part) : part)
    if (!decoded) return bytes
    chunks.push(decoded, new Uint8Array([10]))
  }
  const contents = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let offset = 0
  for (const c of chunks) {
    contents.set(c, offset)
    offset += c.length
  }
  const next = rewrite(contents, page.node.Resources(), initialContentState())
  if (next) page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(next)))

  for (const ref of images.values()) {
    const object = doc.context.lookup(ref)
    if (!(object instanceof PDFRawStream)) continue
    try {
      const image = await processImage(doc, object, colors, options)
      if (image) doc.context.assign(ref, image)
    } catch {
      /* the image stays as it is */
    }
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false })
}

/** An image XObject through `colors`, as a new RGB image stream; null to keep it as it is. */
async function processImage(
  doc: PDFDocument,
  image: PDFRawStream,
  colors: PdfPictureColors,
  options: PdfColorOptions,
): Promise<PDFRawStream | null> {
  const { dict } = image
  const width = numberOf(dict, 'Width')
  const height = numberOf(dict, 'Height')
  if (!width || !height || !Number.isSafeInteger(width) || !Number.isSafeInteger(height))
    return null
  let pixels = await decodedPixels(doc, image, width, height, options).catch(() => null)
  if (!pixels && options.rasterizeImage) {
    pixels = await options.rasterizeImage(
      await imageAlonePdf(doc, image, width, height),
      width,
      height,
    )
    if (pixels.width !== width || pixels.height !== height) return null
  }
  if (!pixels) return null
  const { rgb, alpha } = pixelsToSamples(mapPixels(pixels, colors, options.whiteTolerance))
  const context = doc.context
  const entries: Record<string, PDFObject> = {
    Type: N('XObject'),
    Subtype: N('Image'),
    Width: PDFNumber.of(width),
    Height: PDFNumber.of(height),
    ColorSpace: N('DeviceRGB'),
    BitsPerComponent: PDFNumber.of(8),
  }
  const interpolate = dict.get(N('Interpolate'))
  if (interpolate) entries.Interpolate = interpolate
  if (alpha) {
    entries.SMask = context.register(
      context.flateStream(alpha, {
        Type: 'XObject',
        Subtype: 'Image',
        Width: width,
        Height: height,
        ColorSpace: 'DeviceGray',
        BitsPerComponent: 8,
      }),
    )
  }
  return context.flateStream(rgb, entries)
}

/**
 * The image's pixels, its soft mask applied, as decoded here; null when they cannot be (a filter
 * or color space not read here, a `/Mask`, a soft mask that is not 8-bit at the image's size).
 */
async function decodedPixels(
  doc: PDFDocument,
  image: PDFRawStream,
  width: number,
  height: number,
  options: PdfColorOptions,
): Promise<RgbaPixels | null> {
  const { dict } = image
  if (dict.has(N('Mask'))) return null
  const filters = filterNames(dict)
  let pixels: RgbaPixels | null
  if (filters.length === 1 && filters[0] === 'DCTDecode') {
    pixels = await options.decodeJpeg(image.getContents())
    if (pixels.width !== width || pixels.height !== height) return null
  } else {
    const space = imageSpace(doc, dict.lookup(N('ColorSpace')))
    const bits = numberOf(dict, 'BitsPerComponent') ?? 8
    const samples = streamBytes(image)
    if (!space || !samples || ![1, 2, 4, 8, 16].includes(bits)) return null
    pixels = samplesToPixels(
      samples,
      width,
      height,
      space,
      bits,
      numbersOf(dict.lookup(N('Decode'))) ?? undefined,
    )
  }
  if (!pixels) return null
  const softMask = dict.lookup(N('SMask'))
  if (softMask) {
    if (!(softMask instanceof PDFRawStream)) return null
    const maskWidth = numberOf(softMask.dict, 'Width')
    const maskHeight = numberOf(softMask.dict, 'Height')
    const maskBits = numberOf(softMask.dict, 'BitsPerComponent')
    const mask = streamBytes(softMask)
    if (!mask || maskBits !== 8 || maskWidth !== width || maskHeight !== height) return null
    applySoftMask(pixels, mask, width, height)
  }
  return pixels
}

/**
 * A one-page PDF, `width` by `height` points, whose page draws only `image` (copied with what it
 * names: color space, masks, JBIG2 globals) over its whole box, for `rasterizeImage`.
 */
export async function imageAlonePdf(
  doc: PDFDocument,
  image: PDFRawStream,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const alone = await PDFDocument.create({ updateMetadata: false })
  const ref = alone.context.register(PDFObjectCopier.for(doc.context, alone.context).copy(image))
  const page = alone.addPage([width, height])
  const name = page.node.newXObject('Im', ref)
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(width, 0, 0, height, 0, 0),
    drawObject(name),
    popGraphicsState(),
  )
  return alone.save({ useObjectStreams: false, updateFieldAppearances: false })
}
