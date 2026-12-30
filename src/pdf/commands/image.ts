/**
 * The commands on placed images: Flip, Rotate 90°, Reset crop, Reset ratio, Reset size and Replace
 * image. Each gives the geometry edits of the selection for one `setMarkupGeometriesMutation` (one
 * undo step; a locked markup refuses it), and `imageCommandReason` says why a command is not
 * offered.
 *
 * - Flip, the resets and Replace act on image markups. Rotate 90° also turns stamps, whose box
 *   turns the same way.
 * - Markups of other kinds in the selection are left alone.
 */
import {
  croppedImageGeometry,
  flippedImageGeometry,
  imageIsStretched,
  quarterTurnedBox,
  replacedImageGeometry,
  resizedImageGeometry,
  unstretchedImageGeometry,
} from '../markups/geometry/image'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfImageGeometry } from '../model/stamp'
import type { PdfMarkupGeometryEdit } from './markups'

export type PdfImageMarkup = Extract<PdfMarkup, { kind: 'image' }>

export const PDF_IMAGE_COMMANDS = [
  'crop',
  'flip-horizontal',
  'flip-vertical',
  'rotate-left',
  'rotate-right',
  'replace',
  'save-as',
  'reset-crop',
  'reset-ratio',
  'reset-size',
] as const
export type PdfImageCommand = (typeof PDF_IMAGE_COMMANDS)[number]

export const IMAGE_COMMAND_REASONS = Object.freeze({
  none: 'Select an image first',
  one: 'Select one image',
  locked: 'Locked',
  notCropped: 'The image is not cropped',
  notStretched: 'The image has its own ratio',
  noBox: 'Select an image or a stamp first',
})

/** The markups of `ids`, in the document's order. */
const selected = (document: PdfDocument, ids: readonly string[]): PdfMarkup[] => {
  const wanted = new Set(ids)
  return document.records.markups.filter((markup) => wanted.has(markup.id))
}

/** The image markups among `ids`. */
export const selectedImages = (document: PdfDocument, ids: readonly string[]): PdfImageMarkup[] =>
  selected(document, ids).filter((markup): markup is PdfImageMarkup => markup.kind === 'image')

/** Why `command` is not offered for the selection `ids`, or null when it is. */
export function imageCommandReason(
  document: PdfDocument,
  ids: readonly string[],
  command: PdfImageCommand,
): string | null {
  const markups = selected(document, ids)
  const images = markups.filter((markup): markup is PdfImageMarkup => markup.kind === 'image')
  if (command === 'rotate-left' || command === 'rotate-right') {
    const boxes = markups.filter((markup) => markup.kind === 'image' || markup.kind === 'stamp')
    if (!boxes.length) return IMAGE_COMMAND_REASONS.noBox
    return boxes.every((markup) => markup.locked) ? IMAGE_COMMAND_REASONS.locked : null
  }
  if (!images.length) return IMAGE_COMMAND_REASONS.none
  const single = command === 'crop' || command === 'replace' || command === 'save-as'
  if (single && (images.length !== 1 || markups.length !== 1)) return IMAGE_COMMAND_REASONS.one
  // Saving the file changes nothing: a locked image offers it.
  if (command === 'save-as') return null
  if (images.every((image) => image.locked)) return IMAGE_COMMAND_REASONS.locked
  const unlocked = images.filter((image) => !image.locked)
  if (command === 'reset-crop' && !unlocked.some((image) => image.geometry.crop))
    return IMAGE_COMMAND_REASONS.notCropped
  if (command === 'reset-ratio' && !unlocked.some((image) => imageIsStretched(image.geometry)))
    return IMAGE_COMMAND_REASONS.notStretched
  return null
}

/** One stored picture a document's image markups show. */
export interface PdfDocumentImage {
  assetId: string
  mediaType: PdfImageGeometry['mediaType']
  pixelWidth: number
  pixelHeight: number
  /** The subject of the newest markup that shows it. */
  name: string
  /** How many image markups show it. */
  count: number
}

/**
 * The distinct pictures of a document's image markups, newest first: what Image from this PDF
 * offers to place again.
 */
export function documentImages(document: PdfDocument): PdfDocumentImage[] {
  const byAsset = new Map<string, PdfDocumentImage & { at: string }>()
  for (const markup of document.records.markups) {
    if (markup.kind !== 'image') continue
    const { assetId, mediaType, pixelWidth, pixelHeight } = markup.geometry
    const known = byAsset.get(assetId)
    const newer = !known || markup.createdAt >= known.at
    byAsset.set(assetId, {
      assetId,
      mediaType,
      pixelWidth,
      pixelHeight,
      name: newer ? markup.subject || 'Image' : known.name,
      count: (known?.count ?? 0) + 1,
      at: newer ? markup.createdAt : known.at,
    })
  }
  return [...byAsset.values()]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .map(({ at: _at, ...image }) => image)
}

/** Why each image command is not offered for `ids`, or null; without a document, none is. */
export function imageCommandReasons(
  document: PdfDocument | null | undefined,
  ids: readonly string[],
): Record<PdfImageCommand, string | null> {
  return Object.fromEntries(
    PDF_IMAGE_COMMANDS.map((command) => [
      command,
      document ? imageCommandReason(document, ids, command) : IMAGE_COMMAND_REASONS.none,
    ]),
  ) as Record<PdfImageCommand, string | null>
}

const editsOf = (
  markups: readonly PdfMarkup[],
  change: (markup: PdfMarkup) => PdfMarkup['geometry'] | null,
): PdfMarkupGeometryEdit[] =>
  markups.flatMap((markup) => {
    if (markup.locked) return []
    const geometry = change(markup)
    return geometry ? [{ id: markup.id, geometry }] : []
  })

const ofImage =
  (change: (geometry: PdfImageGeometry) => PdfImageGeometry | null) => (markup: PdfMarkup) =>
    markup.kind === 'image' ? change(markup.geometry) : null

/**
 * The edits of `command` over the unlocked markups of `ids`; `sizes`: the paper size of each
 * image's whole picture by asset id, for Reset size (an image without one keeps its size).
 */
export function imageCommandEdits(
  document: PdfDocument,
  ids: readonly string[],
  command: Exclude<PdfImageCommand, 'crop' | 'replace' | 'save-as'>,
  sizes?: ReadonlyMap<string, { widthMm: number; heightMm: number }>,
): PdfMarkupGeometryEdit[] {
  const markups = selected(document, ids)
  switch (command) {
    case 'flip-horizontal':
      return editsOf(
        markups,
        ofImage((geometry) => flippedImageGeometry(geometry, 'x')),
      )
    case 'flip-vertical':
      return editsOf(
        markups,
        ofImage((geometry) => flippedImageGeometry(geometry, 'y')),
      )
    case 'rotate-left':
    case 'rotate-right': {
      const direction = command === 'rotate-left' ? 'left' : 'right'
      return editsOf(markups, (markup) =>
        markup.kind === 'image' || markup.kind === 'stamp'
          ? {
              ...structuredClone(markup.geometry),
              box: quarterTurnedBox(markup.geometry.box, direction),
            }
          : null,
      )
    }
    case 'reset-crop':
      return editsOf(
        markups,
        ofImage((geometry) => (geometry.crop ? croppedImageGeometry(geometry, null) : null)),
      )
    case 'reset-ratio':
      return editsOf(
        markups,
        ofImage((geometry) =>
          imageIsStretched(geometry) ? unstretchedImageGeometry(geometry) : null,
        ),
      )
    case 'reset-size':
      return editsOf(
        markups,
        ofImage((geometry) => {
          const size = sizes?.get(geometry.assetId)
          return size ? resizedImageGeometry(geometry, size) : null
        }),
      )
  }
}

/** Replace image: the edit that shows another stored picture in the image `id`. */
export function replaceImageEdit(
  document: PdfDocument,
  id: string,
  image: Pick<PdfImageGeometry, 'assetId' | 'mediaType' | 'pixelWidth' | 'pixelHeight'> &
    Partial<Pick<PdfImageGeometry, 'fileName'>>,
): PdfMarkupGeometryEdit | null {
  const [markup] = selectedImages(document, [id])
  return markup ? { id, geometry: replacedImageGeometry(markup.geometry, image) } : null
}
