/**
 * Atomic validation of vector art (`PdfVectorArt`, `stamp.ts`): the art of a placed signature in a
 * document and of a saved signature in the browser's store. Every error is listed; art with any
 * error is refused as a whole, never repaired.
 */
import { isFiniteNumber, isPlainObject, keysOf, unsupportedKeys } from '../../model/validation'
import { PDF_VECTOR_ART_MAX_NUMBERS, type PdfVectorArt } from './stamp'

type StrokeArt = Extract<PdfVectorArt, { paint: 'stroke' }>
type FillArt = Extract<PdfVectorArt, { paint: 'fill' }>

const VECTOR_ART_KEYS = {
  stroke: keysOf<StrokeArt>()(['paint', 'width', 'height', 'strokeWidth', 'paths']),
  fill: keysOf<FillArt>()(['paint', 'width', 'height', 'shapes']),
} as const

/** Fewest numbers of a stroked path (two points) and of a filled ring (three points). */
const MIN_PATH_NUMBERS = 4
const MIN_RING_NUMBERS = 6

/** A flat coordinate list `[x0, y0, x1, y1, …]` of finite numbers, at least `fewest` of them. */
const isCoordinateList = (value: unknown, fewest: number): value is number[] =>
  Array.isArray(value) &&
  value.length >= fewest &&
  value.length % 2 === 0 &&
  value.every((number) => isFiniteNumber(number))

/**
 * The errors of vector art; empty when valid. `where` names what holds it ("Markup 3", "The
 * signature of Ann Lee") and starts each message.
 */
export function vectorArtErrors(art: unknown, where: string): string[] {
  if (!isPlainObject(art) || (art.paint !== 'stroke' && art.paint !== 'fill'))
    return [`${where} needs stroked or filled vector art.`]
  const errors = unsupportedKeys(art, VECTOR_ART_KEYS[art.paint]).map(
    (key) => `The vector art of ${where} has an unsupported field "${key}".`,
  )
  if (
    !isFiniteNumber(art.width) ||
    art.width <= 0 ||
    !isFiniteNumber(art.height) ||
    art.height <= 0
  )
    errors.push(`${where} needs a positive vector art width and height.`)
  let numbers = 0
  if (art.paint === 'stroke') {
    if (!isFiniteNumber(art.strokeWidth) || art.strokeWidth <= 0)
      errors.push(`${where} needs a positive vector art stroke width.`)
    if (!Array.isArray(art.paths) || !art.paths.length)
      errors.push(`${where} needs at least one vector art path.`)
    else if (!art.paths.every((path) => isCoordinateList(path, MIN_PATH_NUMBERS)))
      errors.push(`${where} needs vector art paths of at least two finite points.`)
    else for (const path of art.paths as number[][]) numbers += path.length
  } else {
    if (!Array.isArray(art.shapes) || !art.shapes.length)
      errors.push(`${where} needs at least one vector art shape.`)
    else if (
      !art.shapes.every(
        (shape) =>
          Array.isArray(shape) &&
          shape.length > 0 &&
          shape.every((ring) => isCoordinateList(ring, MIN_RING_NUMBERS)),
      )
    )
      errors.push(`${where} needs vector art shapes of rings of at least three finite points.`)
    else
      for (const shape of art.shapes as number[][][])
        for (const ring of shape) numbers += ring.length
  }
  if (numbers > PDF_VECTOR_ART_MAX_NUMBERS)
    errors.push(
      `${where} needs vector art of at most ${PDF_VECTOR_ART_MAX_NUMBERS} coordinates (it has ${numbers}).`,
    )
  return errors
}
