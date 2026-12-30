/**
 * The geometry of a cropped and flipped image markup (schema 15). Pure.
 *
 * - `crop` names the part of the stored picture the markup shows, in fractions of the picture
 *   (x from its left, y from its top). The markup's box is that part's place on the page, so a
 *   crop never moves the picture: the box shrinks to the kept part.
 * - `flipX` and `flipY` mirror what is shown (the kept part) inside the box, left to right and
 *   top to bottom. They do not change which part of the stored picture is kept.
 * - A side grip may stretch the box; `imageRatio` is the shape that is not stretched.
 */
import { clamp01 } from '../../../units/numbers'
import type { PdfMarkupBox } from '../../model/markup'
import type { PdfImageCrop, PdfImageGeometry } from '../../model/stamp'
import { boxToPage } from './box'

const MM_PER_INCH = 25.4

/** The whole picture. */
export const FULL_IMAGE_CROP: Readonly<PdfImageCrop> = Object.freeze({
  x: 0,
  y: 0,
  width: 1,
  height: 1,
})

/** Crop limits. */
export const IMAGE_CROP = Object.freeze({
  /** The smallest kept part along a side, a fraction of the picture. */
  minFraction: 0.01,
  /** Fractions closer than this to 0 or 1 are the picture's edge (a full crop is not saved). */
  epsilon: 1e-6,
})

type Crop = PdfImageCrop
type Shown = Pick<PdfImageGeometry, 'crop' | 'flipX' | 'flipY'>

/** The part of the picture a markup shows (the whole when it is not cropped). */
export const imageCrop = (geometry: Pick<PdfImageGeometry, 'crop'>): Crop =>
  geometry.crop ? { ...geometry.crop } : { ...FULL_IMAGE_CROP }

/** `crop` inside the picture, each side at least `IMAGE_CROP.minFraction`. */
export function normalizedCrop(crop: Crop): Crop {
  const min = IMAGE_CROP.minFraction
  const x = Math.min(clamp01(crop.x), 1 - min)
  const y = Math.min(clamp01(crop.y), 1 - min)
  return {
    x,
    y,
    width: Math.min(1 - x, Math.max(min, crop.width)),
    height: Math.min(1 - y, Math.max(min, crop.height)),
  }
}

/** Whether `crop` is the whole picture. */
export const isFullCrop = (crop: Crop): boolean =>
  crop.x <= IMAGE_CROP.epsilon &&
  crop.y <= IMAGE_CROP.epsilon &&
  crop.width >= 1 - IMAGE_CROP.epsilon &&
  crop.height >= 1 - IMAGE_CROP.epsilon

/**
 * Where the part `part` of the picture lies in the box of a markup showing `shown`: fractions of
 * the box, `left` and `right` from its left side and `top` and `bottom` from its top (they lie
 * outside 0 to 1 for a part beyond what is shown).
 */
function partInBox(shown: Shown, part: Crop) {
  const kept = imageCrop(shown)
  const u0 = (part.x - kept.x) / kept.width
  const u1 = (part.x + part.width - kept.x) / kept.width
  const v0 = (part.y - kept.y) / kept.height
  const v1 = (part.y + part.height - kept.y) / kept.height
  const [left, right] = shown.flipX ? [1 - u1, 1 - u0] : [u0, u1]
  const [top, bottom] = shown.flipY ? [1 - v1, 1 - v0] : [v0, v1]
  return { left, right, top, bottom }
}

/** The box, on the page, of the part `part` of the picture of a markup with `geometry`. */
export function imagePartBox(
  geometry: Pick<PdfImageGeometry, 'box' | 'crop' | 'flipX' | 'flipY'>,
  part: Crop,
): PdfMarkupBox {
  const { box } = geometry
  const { left, right, top, bottom } = partInBox(geometry, part)
  return {
    // Box-local y is up, the picture's y is down.
    center: boxToPage(box, {
      x: ((left + right) / 2 - 0.5) * box.widthMm,
      y: (0.5 - (top + bottom) / 2) * box.heightMm,
    }),
    widthMm: (right - left) * box.widthMm,
    heightMm: (bottom - top) * box.heightMm,
    rotationDeg: box.rotationDeg,
  }
}

/** The box the whole picture would take on the page (the crop session's dimmed picture). */
export const uncroppedImageBox = (
  geometry: Pick<PdfImageGeometry, 'box' | 'crop' | 'flipX' | 'flipY'>,
): PdfMarkupBox => imagePartBox(geometry, FULL_IMAGE_CROP)

/**
 * `geometry` showing the part `crop` of its picture instead: the box becomes that part's place, so
 * the picture stays where it is. The whole picture (or null) removes the crop.
 */
export function croppedImageGeometry(
  geometry: PdfImageGeometry,
  crop: Crop | null,
): PdfImageGeometry {
  const part = normalizedCrop(crop ?? FULL_IMAGE_CROP)
  const { crop: _crop, ...rest } = geometry
  return {
    ...structuredClone(rest),
    box: imagePartBox(geometry, part),
    ...(isFullCrop(part) ? {} : { crop: part }),
  }
}

/** `geometry` mirrored left to right (`x`) or top to bottom (`y`); the box stays. */
export function flippedImageGeometry(
  geometry: PdfImageGeometry,
  axis: 'x' | 'y',
): PdfImageGeometry {
  const { flipX, flipY, ...rest } = structuredClone(geometry)
  const x = axis === 'x' ? !flipX : !!flipX
  const y = axis === 'y' ? !flipY : !!flipY
  return { ...rest, ...(x ? { flipX: true } : {}), ...(y ? { flipY: true } : {}) }
}

/** The part of the stored picture a markup shows, in whole pixels from its top left. */
export function imageKeptPixels(
  geometry: Pick<PdfImageGeometry, 'crop' | 'pixelWidth' | 'pixelHeight'>,
): { x: number; y: number; width: number; height: number } {
  const crop = imageCrop(geometry)
  const x = Math.min(geometry.pixelWidth - 1, Math.max(0, Math.round(crop.x * geometry.pixelWidth)))
  const y = Math.min(
    geometry.pixelHeight - 1,
    Math.max(0, Math.round(crop.y * geometry.pixelHeight)),
  )
  return {
    x,
    y,
    width: Math.min(
      geometry.pixelWidth - x,
      Math.max(1, Math.round(crop.width * geometry.pixelWidth)),
    ),
    height: Math.min(
      geometry.pixelHeight - y,
      Math.max(1, Math.round(crop.height * geometry.pixelHeight)),
    ),
  }
}

/** Width over height of what a markup shows, unstretched. */
export function imageRatio(
  geometry: Pick<PdfImageGeometry, 'crop' | 'pixelWidth' | 'pixelHeight'>,
): number {
  const crop = imageCrop(geometry)
  return (crop.width * geometry.pixelWidth) / (crop.height * geometry.pixelHeight)
}

/** Whether the box has another shape than what it shows (a side grip stretched it). */
export function imageIsStretched(geometry: PdfImageGeometry, tolerance = 1e-3): boolean {
  const ratio = imageRatio(geometry)
  return Math.abs(geometry.box.widthMm / geometry.box.heightMm - ratio) > tolerance * ratio
}

/** Reset ratio: the box keeps its center, width and turn; its height follows the picture. */
export function unstretchedImageGeometry(geometry: PdfImageGeometry): PdfImageGeometry {
  const copy = structuredClone(geometry)
  copy.box.heightMm = copy.box.widthMm / imageRatio(geometry)
  return copy
}

/**
 * Reset size: the box keeps its center and turn and takes the size of what it shows at
 * `sizeMm`, the paper size of the whole picture.
 */
export function resizedImageGeometry(
  geometry: PdfImageGeometry,
  sizeMm: { widthMm: number; heightMm: number },
): PdfImageGeometry {
  const crop = imageCrop(geometry)
  const copy = structuredClone(geometry)
  copy.box.widthMm = sizeMm.widthMm * crop.width
  copy.box.heightMm = sizeMm.heightMm * crop.height
  return copy
}

/** Rotate 90°: the box turned a quarter turn about its center (`left`: counter-clockwise). */
export function quarterTurnedBox(box: PdfMarkupBox, direction: 'left' | 'right'): PdfMarkupBox {
  const turned = (((box.rotationDeg + (direction === 'left' ? 90 : -90)) % 360) + 360) % 360
  return { ...box, center: { ...box.center }, rotationDeg: turned }
}

/**
 * Replace image: another stored picture in the markup's place. The box keeps its center, width
 * and turn, its height follows the new picture; the crop is cleared and the flips stay.
 */
export function replacedImageGeometry(
  geometry: PdfImageGeometry,
  image: Pick<PdfImageGeometry, 'assetId' | 'mediaType' | 'pixelWidth' | 'pixelHeight'> &
    Partial<Pick<PdfImageGeometry, 'fileName'>>,
): PdfImageGeometry {
  // The replacing file's name, or none: the old file's name no longer says what is shown.
  const { crop: _crop, fileName: _fileName, ...rest } = structuredClone(geometry)
  return {
    ...rest,
    box: { ...rest.box, heightMm: (rest.box.widthMm * image.pixelHeight) / image.pixelWidth },
    assetId: image.assetId,
    mediaType: image.mediaType,
    pixelWidth: image.pixelWidth,
    pixelHeight: image.pixelHeight,
    ...(image.fileName ? { fileName: image.fileName } : {}),
  }
}

/** The resolution of what a markup shows at its size on the page, pixels per inch (the lower axis). */
export function imageEffectivePpi(geometry: PdfImageGeometry): number {
  const kept = imageKeptPixels(geometry)
  return Math.min(
    (kept.width / geometry.box.widthMm) * MM_PER_INCH,
    (kept.height / geometry.box.heightMm) * MM_PER_INCH,
  )
}

/**
 * The texture coordinates of the box's corners for a picture whose (0, 0) is its lower left:
 * `[u, v]` of the box's lower-left, lower-right, upper-left and upper-right corners.
 */
export function imageCornerUvs(shown: Shown): [number, number][] {
  const crop = imageCrop(shown)
  let [uLeft, uRight] = [crop.x, crop.x + crop.width]
  let [vTop, vBottom] = [1 - crop.y, 1 - crop.y - crop.height]
  if (shown.flipX) [uLeft, uRight] = [uRight, uLeft]
  if (shown.flipY) [vTop, vBottom] = [vBottom, vTop]
  return [
    [uLeft, vBottom],
    [uRight, vBottom],
    [uLeft, vTop],
    [uRight, vTop],
  ]
}
