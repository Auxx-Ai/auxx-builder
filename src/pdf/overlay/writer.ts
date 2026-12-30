/**
 * The Overlay Pages writer (brief P5-j): two or more pages of any PDFs stacked on one new page,
 * each in its own color and its own PDF layer.
 *
 * - The new page is the first input's page box (its crop box clipped to the media box, as pdf.js
 *   reads it) with the first input's `UserUnit` and the rotation asked for, so page mm of the new
 *   page are page mm of the first input.
 * - Each input page is embedded as a vector form XObject (pdf-lib `embedPage`, its box at the
 *   form's origin) inside a transparency group form (isolated, RGB) that paints white, then the
 *   page, then a rectangle of the input's color with the Lighten blend mode: black lines take the
 *   color, white stays white. The group is drawn with the Multiply blend mode, so the layers
 *   combine (red and green lines over each other read dark; white shows what lies under it).
 * - The group is placed by a `cm` that maps the input's page mm to the first page's mm (the
 *   alignment of L7, `similarityAffine`), with the unit change of each page's `UserUnit`.
 * - Each placement is marked content `/OC /OCn BDC … EMC` of an optional content group named
 *   after its source; the catalog's `/OCProperties` lists the groups in input order, all on.
 *
 * A viewer that ignores blend modes draws each layer as its colored rectangle over the ones before
 * (see the plan's risks). A page that cannot be read or embedded (an encrypted or broken file)
 * refuses the whole overlay, naming the page; no raster fallback in 5a.
 *
 * Pure over bytes: no DOM, no pdf.js; the `pdf.overlay` job (`./overlay-job.ts`) runs it in a
 * worker and the unit tests in Node.
 */
import {
  degrees,
  PDFArray,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib'
import { mmPerUserUnit, type PdfPageFrame } from '../../integrations/pdf/page-geometry'
import { pdfLibPageFrame } from '../export/page-space'

/** An affine `[a, b, c, d, e, f]` in page mm: `x' = a x + c y + e`, `y' = b x + d y + f`. */
export type OverlayAffine = [number, number, number, number, number, number]

export const IDENTITY_AFFINE: OverlayAffine = [1, 0, 0, 1, 0, 0]

/** One input page: its file, page and color, and where it lands on the first. */
export interface OverlayLayerInput {
  /** Index into `OverlayWriterInput.files`. */
  file: number
  /** The page of the file, from 0 (`PdfPage.sourceIndex`). */
  pageIndex: number
  /** The PDF layer's name, also the page named by a refusal. */
  name: string
  /** `#rrggbb`. */
  color: string
  /** This page's mm → the first page's mm (absent: the identity, lower-left corners together). */
  transform?: OverlayAffine
}

export interface OverlayWriterInput {
  /** Each source file once (several inputs may be pages of one file). */
  files: Uint8Array[]
  /** At least two; the first sets the page. */
  layers: OverlayLayerInput[]
  /** The new PDF's title. */
  title: string
  /** Clockwise `/Rotate` of the new page (default 0): the first input's rotation. */
  rotation?: 0 | 90 | 180 | 270
}

export type OverlayWriterOutput =
  | { status: 'done'; bytes: Uint8Array }
  | { status: 'refused'; message: string }

export const OVERLAY_REFUSALS = Object.freeze({
  tooFew: 'Pick at least two pages to overlay.',
  encrypted: (name: string) =>
    `${name} cannot be overlaid: its PDF is encrypted. Open an unencrypted copy instead.`,
  unreadable: (name: string) => `${name} cannot be overlaid: its PDF could not be read.`,
  noPage: (name: string) => `${name} cannot be overlaid: the page is not in its PDF.`,
  notEmbeddable: (name: string) => `${name} cannot be overlaid: its page could not be embedded.`,
  color: (name: string) => `${name} needs a color.`,
})

/** The progress of a write: `done` of `total` inputs embedded. */
export type OverlayProgress = (done: number, total: number) => void

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i

/** `#rrggbb` as PDF `rg` operands (0 to 1), or null. */
export function overlayRgb(hex: string): [number, number, number] | null {
  const match = HEX.exec(hex.trim())
  if (!match) return null
  return [match[1], match[2], match[3]].map((part) => Number.parseInt(part, 16) / 255) as [
    number,
    number,
    number,
  ]
}

/** A number for a content stream: fixed point, no exponent, no trailing zeros. */
const num = (value: number): string => {
  const text = (Math.abs(value) < 1e-9 ? 0 : value).toFixed(6)
  return text.replace(/\.?0+$/, '') || '0'
}

/** The `cm` operands placing an input's group (its page box at the origin) on the new page. */
export function overlayPlacement(
  input: PdfPageFrame,
  base: PdfPageFrame,
  transform: OverlayAffine = IDENTITY_AFFINE,
): OverlayAffine {
  // Group units → input page mm → (alignment) → first page mm → new page units.
  const inMm = mmPerUserUnit(input)
  const out = 1 / mmPerUserUnit(base)
  const [a, b, c, d, e, f] = transform
  return [a * inMm * out, b * inMm * out, c * inMm * out, d * inMm * out, e * out, f * out]
}

const randomHex = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()

/**
 * pdf-lib's `EncryptedPDFError`: its classes are compiled to ES5, so `instanceof` and `name` do not
 * tell it; its message does.
 */
const isEncryptedError = (error: unknown) =>
  error instanceof Error && /is encrypted/i.test(error.message)

interface LoadedFile {
  document: PDFDocument | null
  error: 'encrypted' | 'unreadable' | null
}

/** The overlay PDF of `input`, or the refusal naming the first input that cannot be embedded. */
export async function writeOverlayPdf(
  input: OverlayWriterInput,
  options: { signal?: AbortSignal; onProgress?: OverlayProgress } = {},
): Promise<OverlayWriterOutput> {
  const { layers } = input
  if (layers.length < 2) return { status: 'refused', message: OVERLAY_REFUSALS.tooFew }
  for (const layer of layers)
    if (!overlayRgb(layer.color))
      return { status: 'refused', message: OVERLAY_REFUSALS.color(layer.name) }

  const loaded = new Map<number, LoadedFile>()
  const load = async (index: number): Promise<LoadedFile> => {
    const known = loaded.get(index)
    if (known) return known
    const bytes = input.files[index]
    let file: LoadedFile
    if (!bytes) file = { document: null, error: 'unreadable' }
    else
      try {
        file = { document: await PDFDocument.load(bytes, { updateMetadata: false }), error: null }
      } catch (error) {
        file = {
          document: null,
          error: isEncryptedError(error) ? 'encrypted' : 'unreadable',
        }
      }
    loaded.set(index, file)
    return file
  }

  // Every source page first, so a refusal comes before any work on the new file.
  const sources: { page: PDFPage; frame: PdfPageFrame }[] = []
  for (const layer of layers) {
    options.signal?.throwIfAborted()
    const file = await load(layer.file)
    if (!file.document)
      return {
        status: 'refused',
        message:
          file.error === 'encrypted'
            ? OVERLAY_REFUSALS.encrypted(layer.name)
            : OVERLAY_REFUSALS.unreadable(layer.name),
      }
    const pages = file.document.getPages()
    const page = Number.isInteger(layer.pageIndex) ? pages[layer.pageIndex] : undefined
    if (!page) return { status: 'refused', message: OVERLAY_REFUSALS.noPage(layer.name) }
    let frame: PdfPageFrame
    try {
      frame = pdfLibPageFrame(page)
    } catch {
      return { status: 'refused', message: OVERLAY_REFUSALS.notEmbeddable(layer.name) }
    }
    sources.push({ page, frame })
  }

  const out = await PDFDocument.create()
  const context = out.context
  const base = sources[0].frame
  const [bx0, by0, bx1, by1] = base.view
  const page = out.addPage([bx1 - bx0, by1 - by0])
  if (base.userUnit !== 1) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(base.userUnit))
  if (input.rotation) page.setRotation(degrees(input.rotation))

  const lighten = context.register(context.obj({ Type: 'ExtGState', BM: 'Lighten' }))
  const multiply = context.register(context.obj({ Type: 'ExtGState', BM: 'Multiply' }))
  const groups: Record<string, PDFRef> = {}
  const properties: Record<string, PDFRef> = {}
  const ocgs: PDFRef[] = []
  let content = ''

  for (let i = 0; i < layers.length; i++) {
    options.signal?.throwIfAborted()
    const layer = layers[i]
    const { page: source, frame } = sources[i]
    const [x0, y0, x1, y1] = frame.view
    const width = x1 - x0
    const height = y1 - y0
    // A page without content embeds as an empty form (pdf-lib refuses a page with no /Contents);
    // the source's annotations are not drawn by the form and not copied along.
    if (!source.node.Contents()) source.node.set(PDFName.of('Contents'), source.doc.context.obj([]))
    source.node.delete(PDFName.of('Annots'))
    let pageForm: PDFRef
    try {
      const embedded = await out.embedPage(source, {
        left: x0,
        bottom: y0,
        right: x1,
        top: y1,
      })
      await embedded.embed()
      pageForm = embedded.ref
    } catch {
      return { status: 'refused', message: OVERLAY_REFUSALS.notEmbeddable(layer.name) }
    }
    const [r, g, b] = overlayRgb(layer.color)!
    const box = `0 0 ${num(width)} ${num(height)} re f`
    const groupContent = [
      `q 1 g ${box} Q`,
      'q /P Do Q',
      `q /L gs ${num(r)} ${num(g)} ${num(b)} rg ${box} Q`,
    ].join('\n')
    const group = context.register(
      context.flateStream(groupContent, {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: [0, 0, width, height],
        Group: { Type: 'Group', S: 'Transparency', CS: 'DeviceRGB', I: true, K: false },
        Resources: { XObject: { P: pageForm }, ExtGState: { L: lighten } },
      }),
    )
    const ocg = context.register(
      context.obj({ Type: 'OCG', Name: PDFHexString.fromText(layer.name) }),
    )
    ocgs.push(ocg)
    groups[`G${i}`] = group
    properties[`OC${i}`] = ocg
    const cm = overlayPlacement(frame, base, layer.transform).map(num).join(' ')
    content += `/OC /OC${i} BDC\nq /M gs ${cm} cm /G${i} Do Q\nEMC\n`
    options.onProgress?.(i + 1, layers.length)
  }

  page.node.set(
    PDFName.of('Resources'),
    context.obj({ XObject: groups, ExtGState: { M: multiply }, Properties: properties }),
  )
  page.node.set(PDFName.of('Contents'), context.register(context.flateStream(content)))
  const list = (): PDFArray => context.obj(ocgs) as PDFArray
  out.catalog.set(
    PDFName.of('OCProperties'),
    context.obj({ OCGs: list(), D: { Order: list(), ON: list(), OFF: [], BaseState: 'ON' } }),
  )
  out.setTitle(input.title)
  out.setCreator('Auxx PDF')
  // A file identifier of its own, so two overlays of the same pages are two documents (the
  // session finds an open document by its file's hash).
  const id = PDFHexString.of(randomHex())
  context.trailerInfo.ID = context.obj([id, id])
  return { status: 'done', bytes: await out.save() }
}
