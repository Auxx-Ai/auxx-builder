/**
 * The bytes imported markups need from the source file (`PdfImportAssetNeed`), read with pdf-lib:
 *
 * - `stamp-pdf`: a stamp's appearance as a one-page PDF the size of its transformed `/BBox`, which
 *   the stamp draws scaled to its box.
 * - `image`: an image's `/Image` XObject when it is a JPEG (`/DCTDecode` only: its stream is the
 *   JPEG file); else its appearance as `stamp-pdf`.
 * - `appearance-pdf`: an appearance we cannot draw alike, as a one-page PDF the size of the source
 *   page (its `/MediaBox` the page box, its `UserUnit` the page's) with only that appearance on
 *   it, mapped onto the annotation's `/Rect` as ISO 32000-1 §12.5.5 says: drawn over the page 1:1
 *   in page mm until the markup is edited.
 *
 * Each asset's id is the SHA-256 hex of its bytes; the PDFs are written without metadata so the
 * same appearance gives the same id. A need that cannot be read is left out of the result.
 */
import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib'
import { parseAnnotationRef } from '../model/imported'
import type { PdfImportAsset, PdfImportAssetNeed } from './import'

/** SHA-256 of the bytes in lowercase hex (the asset store's key). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

type Matrix = [number, number, number, number, number, number]

const numbersOf = (value: unknown, count: number): number[] | null => {
  if (!(value instanceof PDFArray) || value.size() !== count) return null
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    const n = value.lookup(i)
    if (!(n instanceof PDFNumber) || !Number.isFinite(n.asNumber())) return null
    out.push(n.asNumber())
  }
  return out
}

/** The form's `/BBox` transformed by its `/Matrix`, as `[x0, y0, x1, y1]`. */
function transformedBox(form: PDFStream): [number, number, number, number] | null {
  const bbox = numbersOf(form.dict.lookup(PDFName.of('BBox')), 4)
  if (!bbox) return null
  const m = (numbersOf(form.dict.lookup(PDFName.of('Matrix')), 6) ?? [1, 0, 0, 1, 0, 0]) as Matrix
  const corners = [
    [bbox[0], bbox[1]],
    [bbox[2], bbox[1]],
    [bbox[2], bbox[3]],
    [bbox[0], bbox[3]],
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
  const xs = corners.map((c) => c[0])
  const ys = corners.map((c) => c[1])
  const box: [number, number, number, number] = [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ]
  return box[2] - box[0] > 0 && box[3] - box[1] > 0 ? box : null
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(6).replace(/0+$/, ''))

/**
 * A one-page PDF whose page is `mediaBox` (user space, with `userUnit`) and draws the form
 * `formRef` of `source` with `cm` (the form's own matrix still applies).
 */
async function formPage(
  source: PDFDocument,
  formRef: PDFRef,
  mediaBox: [number, number, number, number],
  cm: Matrix,
  userUnit = 1,
): Promise<Uint8Array> {
  const out = await PDFDocument.create({ updateMetadata: false })
  const copier = PDFObjectCopier.for(source.context, out.context)
  const form = copier.copy(source.context.lookup(formRef) as PDFStream)
  const formCopy = out.context.register(form)
  const page = out.addPage([mediaBox[2] - mediaBox[0], mediaBox[3] - mediaBox[1]])
  page.setMediaBox(mediaBox[0], mediaBox[1], mediaBox[2] - mediaBox[0], mediaBox[3] - mediaBox[1])
  if (userUnit !== 1) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit))
  page.node.setXObject(PDFName.of('X0'), formCopy)
  const content = out.context.stream(`q ${cm.map(fmt).join(' ')} cm /X0 Do Q`)
  page.node.set(PDFName.of('Contents'), out.context.register(content))
  return out.save({ useObjectStreams: false, updateFieldAppearances: false })
}

/** The form XObject at a saved reference, or null. */
function formAt(source: PDFDocument, ref: string): { ref: PDFRef; form: PDFStream } | null {
  const parsed = parseAnnotationRef(ref)
  if (!parsed) return null
  const pdfRef = PDFRef.of(parsed.objectNumber, parsed.generation)
  const form = source.context.lookup(pdfRef)
  return form instanceof PDFStream ? { ref: pdfRef, form } : null
}

/** A stamp's look: the page is the form's transformed box. */
async function stampPdf(source: PDFDocument, appearanceRef: string): Promise<Uint8Array | null> {
  const found = formAt(source, appearanceRef)
  if (!found) return null
  const box = transformedBox(found.form)
  if (!box) return null
  return formPage(source, found.ref, box, [1, 0, 0, 1, 0, 0])
}

/** An appearance placed on its `/Rect`, on a page the size of the source page. */
async function appearancePdf(
  source: PDFDocument,
  need: Extract<PdfImportAssetNeed['need'], { kind: 'appearance-pdf' }>,
): Promise<Uint8Array | null> {
  const found = formAt(source, need.appearanceRef)
  if (!found) return null
  const box = transformedBox(found.form)
  if (!box) return null
  const [x0, y0, x1, y1] = need.rect
  const sx = (x1 - x0) / (box[2] - box[0])
  const sy = (y1 - y0) / (box[3] - box[1])
  const view = need.view
  const mediaBox: [number, number, number, number] = [
    Math.min(view[0], view[2]),
    Math.min(view[1], view[3]),
    Math.max(view[0], view[2]),
    Math.max(view[1], view[3]),
  ]
  return formPage(
    source,
    found.ref,
    mediaBox,
    [sx, 0, 0, sy, x0 - box[0] * sx, y0 - box[1] * sy],
    need.userUnit,
  )
}

/** A JPEG image XObject's bytes and pixel size, or null when it is not a plain JPEG. */
function jpegOf(
  source: PDFDocument,
  imageRef: string,
): { bytes: Uint8Array; width: number; height: number } | null {
  const parsed = parseAnnotationRef(imageRef)
  if (!parsed) return null
  const image = source.context.lookup(PDFRef.of(parsed.objectNumber, parsed.generation))
  if (!(image instanceof PDFRawStream)) return null
  const filter = image.dict.lookup(PDFName.of('Filter'))
  const names =
    filter instanceof PDFName
      ? [filter.decodeText()]
      : filter instanceof PDFArray
        ? filter.asArray().map((f) => (f instanceof PDFName ? f.decodeText() : ''))
        : []
  if (names.length !== 1 || names[0] !== 'DCTDecode') return null
  const width = image.dict.lookup(PDFName.of('Width'))
  const height = image.dict.lookup(PDFName.of('Height'))
  if (!(width instanceof PDFNumber) || !(height instanceof PDFNumber)) return null
  const w = width.asNumber()
  const h = height.asNumber()
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w <= 0 || h <= 0) return null
  return { bytes: image.getContents(), width: w, height: h }
}

/**
 * Reads every need from the source PDF's `bytes`; the result maps a markup id to its asset.
 * Unreadable bytes give an empty map (every stamp and image then stays drawn).
 */
export async function extractImportAssets(
  bytes: Uint8Array,
  needs: readonly PdfImportAssetNeed[],
): Promise<Map<string, PdfImportAsset>> {
  const result = new Map<string, PdfImportAsset>()
  if (!needs.length) return result
  let source: PDFDocument
  try {
    source = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    })
  } catch {
    return result
  }
  // One asset per appearance or image: needs that share a stream share its bytes.
  const cache = new Map<string, Promise<PdfImportAsset | null>>()
  const once = (key: string, make: () => Promise<PdfImportAsset | null>) => {
    let made = cache.get(key)
    if (!made) {
      made = make().catch(() => null)
      cache.set(key, made)
    }
    return made
  }
  const pdfAsset = async (data: Uint8Array | null): Promise<PdfImportAsset | null> =>
    data ? { assetId: await sha256Hex(data), bytes: data, mediaType: 'application/pdf' } : null
  for (const { markupId, need } of needs) {
    let asset: PdfImportAsset | null = null
    switch (need.kind) {
      case 'stamp-pdf':
        asset = await once(`stamp:${need.appearanceRef}`, async () =>
          pdfAsset(await stampPdf(source, need.appearanceRef)),
        )
        break
      case 'image': {
        if (need.imageRef) {
          const imageRef = need.imageRef
          asset = await once(`jpeg:${imageRef}`, async () => {
            const jpeg = jpegOf(source, imageRef)
            if (!jpeg) return null
            return {
              assetId: await sha256Hex(jpeg.bytes),
              bytes: jpeg.bytes,
              mediaType: 'image/jpeg',
              pixelWidth: jpeg.width,
              pixelHeight: jpeg.height,
            }
          })
        }
        if (!asset && need.appearanceRef) {
          const appearanceRef = need.appearanceRef
          asset = await once(`stamp:${appearanceRef}`, async () =>
            pdfAsset(await stampPdf(source, appearanceRef)),
          )
        }
        break
      }
      case 'appearance-pdf':
        asset = await once(`appearance:${need.appearanceRef}:${need.rect.join(',')}`, async () =>
          pdfAsset(await appearancePdf(source, need)),
        )
        break
    }
    if (asset) result.set(markupId, asset)
  }
  return result
}
