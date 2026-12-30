/**
 * An image markup shows a part of its picture and may be mirrored (schema 15): `crop`, `flipX` and
 * `flipY` on its geometry (`markups/geometry/image.ts`).
 *
 * Stamp and image markups (schema 5): both are boxes turned about their center, with the usual box
 * grips. Their bytes are not saved data: a stamp or image names an asset (SHA-256 hex of its bytes)
 * in the asset store, carried in `.auxx` with the document. A missing asset leaves the markup valid
 * (drawn as a placeholder).
 *
 * A placed signature (schema 6) is a stamp with the source kind `signature`: a copy of the saved
 * signature's mark, vector art drawn by us in the stamp's stroke color or a picture in the asset
 * store. It is a picture of a signature, never a digital signature.
 */
import type { Point2 } from '../../geometry/vec2'
import {
  imageFileBaseName,
  type PdfImageMediaType,
  type PdfStampMediaType,
} from '../../images/file-name'
import type { PdfPictureColors } from '../color-processing/colors'
import type { PdfMarkupBox } from './markup'

/** Bluebeam's standard stamps (brief decision 8), drawn by us; ids are saved. */
export const PDF_STANDARD_STAMP_IDS = [
  'approved',
  'reviewed',
  'rejected',
  'draft',
  'for-construction',
  'not-for-construction',
] as const
export type PdfStandardStampId = (typeof PDF_STANDARD_STAMP_IDS)[number]

/** What each standard stamp shows and its color (`#rrggbb` lowercase; document data, prints). */
export const PDF_STANDARD_STAMPS: Readonly<
  Record<PdfStandardStampId, Readonly<{ text: string; color: string }>>
> = Object.freeze({
  approved: { text: 'APPROVED', color: '#008000' },
  reviewed: { text: 'REVIEWED', color: '#0000ff' },
  rejected: { text: 'REJECTED', color: '#ff0000' },
  draft: { text: 'DRAFT', color: '#ff0000' },
  'for-construction': { text: 'FOR CONSTRUCTION', color: '#008000' },
  'not-for-construction': { text: 'NOT FOR CONSTRUCTION', color: '#ff0000' },
})

export {
  PDF_STAMP_MEDIA_TYPES,
  type PdfStampMediaType,
  PDF_IMAGE_MEDIA_TYPES,
  type PdfImageMediaType,
} from '../../images/file-name'

/**
 * Vector art of a signature mark: paths in a box cropped to the ink. Art units are free (the box is
 * scaled to the stamp's box); the origin is the box's lower-left corner, x to the right and y up,
 * as page mm. A path is a flat list of coordinates `[x0, y0, x1, y1, …]`, curves already flattened.
 * - `stroke` (a drawn mark): open polylines of at least two points (a dot repeats its point),
 *   drawn `strokeWidth` art units wide with round caps and joins. The ink, with half the stroke
 *   width around every path, lies inside the box.
 * - `fill` (a typed mark, glyph outlines): `shapes` are filled one over another; the closed rings
 *   of one shape (at least three points each, the first not repeated) are filled together by the
 *   nonzero winding rule, so a glyph's counters stay open.
 */
export type PdfVectorArt =
  | { paint: 'stroke'; width: number; height: number; strokeWidth: number; paths: number[][] }
  | { paint: 'fill'; width: number; height: number; shapes: number[][][] }

/** The most coordinates (numbers) one vector art may hold, over all its paths. */
export const PDF_VECTOR_ART_MAX_NUMBERS = 40_000

/** A signature mark that is a picture: a PNG or JPEG in the asset store, as a custom stamp's. */
export interface PdfSignaturePictureArt {
  assetId: string
  mediaType: PdfImageMediaType
}

/** Which mark of a saved signature a placed one copies. */
export const PDF_SIGNATURE_MARK_ROLES = ['signature', 'initials'] as const
export type PdfSignatureMarkRole = (typeof PDF_SIGNATURE_MARK_ROLES)[number]

/** A placed signature's subject, by mark (`/Subj` on export). */
export const SIGNATURE_SUBJECTS: Readonly<Record<PdfSignatureMarkRole, string>> = Object.freeze({
  signature: 'Signature',
  initials: 'Initials',
})

/** The height a click places a mark at, mm. */
export const SIGNATURE_DEFAULT_HEIGHT_MM: Readonly<Record<PdfSignatureMarkRole, number>> =
  Object.freeze({ signature: 12, initials: 8 })

/**
 * What a stamp shows.
 * - `standard`: one of `PDF_STANDARD_STAMPS`, drawn by us.
 * - `custom`: a stamp made from a PDF or PNG/JPEG file or a page region; `name` is shown in pickers.
 * - `snapshot`: a page region cut into a stamp at its paper size (Bluebeam's Snapshot,
 *   `/IT /StampSnapshot`; also an imported snapshot, its appearance kept as a one-page PDF).
 * - `signature`: a placed signature: `name` is the signer's name, `mark` which of the saved
 *   signature's marks it copies, `art` vector art drawn by us in `style.strokeColor` (as a standard
 *   stamp is) or a picture in the asset store. A PDF asset is drawn from its first page, scaled to
 *   the box.
 */
export type PdfStampSource =
  | { kind: 'standard'; standardId: PdfStandardStampId }
  | { kind: 'custom'; name: string; assetId: string; mediaType: PdfStampMediaType }
  | { kind: 'snapshot'; assetId: string; mediaType: PdfStampMediaType }
  | {
      kind: 'signature'
      name: string
      mark: PdfSignatureMarkRole
      art: PdfVectorArt | PdfSignaturePictureArt
    }
export type PdfSignatureStampSource = Extract<PdfStampSource, { kind: 'signature' }>

export const PDF_STAMP_SOURCE_KINDS = ['standard', 'custom', 'snapshot', 'signature'] as const

/** Whether a signature's art is a picture in the asset store (else vector art). */
export const isSignaturePictureArt = (
  art: PdfVectorArt | PdfSignaturePictureArt,
): art is PdfSignaturePictureArt => 'assetId' in art

/** The vector art a stamp draws (a signature that is no picture), or null. */
export function stampVectorArt(source: PdfStampSource): PdfVectorArt | null {
  return source.kind === 'signature' && !isSignaturePictureArt(source.art) ? source.art : null
}

/**
 * The file a stamp draws as a picture, or null: a standard stamp and a vector signature are drawn
 * by us and have none.
 */
export function stampPicture(
  source: PdfStampSource,
): { assetId: string; mediaType: PdfStampMediaType } | null {
  if (source.kind === 'standard') return null
  if (source.kind === 'signature')
    return isSignaturePictureArt(source.art)
      ? { assetId: source.art.assetId, mediaType: source.art.mediaType }
      : null
  return { assetId: source.assetId, mediaType: source.mediaType }
}

export interface PdfStampGeometry {
  box: PdfMarkupBox
  source: PdfStampSource
  /**
   * A polygon snapshot's outline (schema 51): its corners in fractions of the box, 0 to 1 from the
   * box's lower-left corner (x right, y up, before the box's rotation), at least three. Its fill
   * and border trace it, and hits and snaps follow it; moving, resizing, turning and scaling the
   * box keep it in step. Snapshots only; absent: the box.
   */
  outline?: Point2[]
  /**
   * A snapshot's color mode (schema 52): drawn on screen and written on export through the
   * processed asset (`src/pdf/color-processing/`), the asset itself never changed. Snapshots only
   * (`stampTakesColors`); absent: drawn as it is (snapshots saved before schema 52, imported
   * Bluebeam snapshots).
   */
  colors?: PdfPictureColors
}

/**
 * Whether a stamp takes a color mode: snapshots now; custom stamps and images later widen this
 * test, not the saved field.
 */
export const stampTakesColors = (source: PdfStampSource): boolean => source.kind === 'snapshot'

/**
 * Whether a stamp takes a frame, the Line and Fill of a rectangle: snapshots only. Standard stamps
 * and signatures draw their own frame and color; custom stamps are not framed.
 */
export const stampTakesFrame = (source: PdfStampSource): boolean => source.kind === 'snapshot'

/** The fewest corners of a snapshot's outline. */
export const SNAPSHOT_OUTLINE_MIN_POINTS = 3

/**
 * A part of a picture, in fractions of it: `x` from its left and `y` from its top, inside 0 to 1
 * with a positive size.
 */
export interface PdfImageCrop {
  x: number
  y: number
  width: number
  height: number
}

export interface PdfImageGeometry {
  /** Where the shown part of the picture (`crop`, else all of it) lies on the page. */
  box: PdfMarkupBox
  /** SHA-256 hex of the image bytes in the asset store. */
  assetId: string
  mediaType: PdfImageMediaType
  /** The image's size in pixels (positive integers), for its aspect ratio and export. */
  pixelWidth: number
  pixelHeight: number
  /** The part of the picture shown (schema 15); absent: the whole picture. */
  crop?: PdfImageCrop
  /** Shown mirrored left to right, top to bottom (schema 15); absent: not mirrored. */
  flipX?: true
  flipY?: true
  /**
   * The name of the file it was placed from (schema 92): the base name only, at most
   * `PDF_IMAGE_FILE_NAME_MAX` characters. Absent: not known (a paste, or placed before schema 92).
   */
  fileName?: string
}

export { PDF_IMAGE_FILE_NAME_MAX, imageFileBaseName } from '../../images/file-name'

/** The saved file name of an image fetched from `url`: its path's last segment, decoded. */
export function urlImageFileName(url: string): string | null {
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return null
  }
  const last = path.split('/').pop() ?? ''
  try {
    return imageFileBaseName(decodeURIComponent(last))
  } catch {
    return imageFileBaseName(last)
  }
}

/** Bluebeam's subject of a snapshot stamp (a new stamp's default subject is `Stamp`). */
export const SNAPSHOT_SUBJECT = 'Snapshot'

/** The asset a stamp names, or `null` for one drawn by us (`stampPicture`). */
export function stampAssetId(source: PdfStampSource): string | null {
  return stampPicture(source)?.assetId ?? null
}
