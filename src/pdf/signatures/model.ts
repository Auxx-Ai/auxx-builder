/**
 * Saved signatures: a picture of a person's signature with optional initials, kept per browser
 * (`./store`) and placed on pages by the Signature tool as a `stamp` markup with the source kind
 * `signature` (`../model/stamp`). Not document data: a placed signature is a copy, so editing or
 * deleting a saved one never changes placed ones. It is a picture, never a digital signature.
 */
import { isNonBlankText, isOneOf, isPlainObject, isSafeId, isText } from '../../model/validation'
import type { PdfSignatureMarkRole, PdfVectorArt } from '../model/stamp'
import { vectorArtErrors } from '../model/vector-art'

/** The pen widths of a drawn mark (the dialog's Width: Fine, Medium, Bold). */
export const PDF_SIGNATURE_PEN_WIDTHS = ['fine', 'medium', 'bold'] as const
export type PdfSignaturePenWidth = (typeof PDF_SIGNATURE_PEN_WIDTHS)[number]

/** Vector art that is stroked (a drawn mark) or filled (a typed mark). */
export type PdfStrokeArt = Extract<PdfVectorArt, { paint: 'stroke' }>
export type PdfFillArt = Extract<PdfVectorArt, { paint: 'fill' }>

/**
 * One mark of a signature, by how it was made.
 * - `drawn`: strokes, smoothed, simplified and cropped to the ink (`stroke` art, which carries the
 *   width it is drawn with); `strokeWidth` is the Width it was drawn with.
 * - `typed`: `text` in the handwriting font `fontId`, turned into glyph outlines when it was made
 *   (`fill` art), so placing and exporting it needs no font.
 * - `image`: a cleaned PNG (near-white made transparent, cropped to the ink, scaled down to the
 *   size cap), base64 without a data URL prefix.
 */
export type PdfSignatureMark =
  | { kind: 'drawn'; art: PdfStrokeArt; strokeWidth: PdfSignaturePenWidth }
  | { kind: 'typed'; art: PdfFillArt; fontId: string; text: string }
  | { kind: 'image'; png: string; pixelWidth: number; pixelHeight: number }

export const PDF_SIGNATURE_MARK_KINDS = ['drawn', 'typed', 'image'] as const
export type PdfSignatureMarkKind = (typeof PDF_SIGNATURE_MARK_KINDS)[number]

/** A saved signature. */
export interface PdfSignature {
  id: string
  /** The signer's name (G6): the label in lists, a typed mark's text and the printed name. */
  name: string
  /** Ink color of drawn and typed marks, `#rrggbb` lowercase (an image keeps its colors). */
  color: string
  signature: PdfSignatureMark
  /** Optional initials. */
  initials: PdfSignatureMark | null
}

/** The ink color of a new signature. */
export const DEFAULT_SIGNATURE_COLOR = '#000000'

/** The `localStorage` key of the saved signatures and its version. */
export const PDF_SIGNATURES_KEY = 'auxx-pdf-signatures'
export const PDF_SIGNATURES_VERSION = 1

/** The saved signatures of this browser, in the order the dialog lists them. */
export interface PdfSignatureBook {
  version: typeof PDF_SIGNATURES_VERSION
  signatures: PdfSignature[]
}

export const emptySignatureBook = (): PdfSignatureBook => ({
  version: PDF_SIGNATURES_VERSION,
  signatures: [],
})

/**
 * The longest base64 text of an image mark. `localStorage` is small, so the image cleanup scales a
 * picture down until its PNG fits: 40,000 characters are 30 KB of PNG, and a signature whose
 * signature and initials are both images stays near 80 KB, under the plan's 100 KB.
 */
export const SIGNATURE_IMAGE_MAX_BASE64_CHARS = 40_000

const isColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)

const isBase64 = (value: string): boolean =>
  value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)

const isPixelSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

/** The errors of one mark; empty when valid. */
export function signatureMarkErrors(value: unknown, where = 'A mark'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  if (value.kind === 'image') {
    const errors: string[] = []
    if (typeof value.png !== 'string' || !isBase64(value.png))
      errors.push(`${where} needs its picture as base64 text.`)
    else if (value.png.length > SIGNATURE_IMAGE_MAX_BASE64_CHARS)
      errors.push(`${where} holds a picture that is too large.`)
    if (!isPixelSize(value.pixelWidth) || !isPixelSize(value.pixelHeight))
      errors.push(`${where} needs a size in whole pixels.`)
    return errors
  }
  if (value.kind === 'drawn') {
    const errors = vectorArtErrors(value.art, where)
    if (isPlainObject(value.art) && value.art.paint !== 'stroke')
      errors.push(`${where} is drawn and needs stroked art.`)
    if (!isOneOf(PDF_SIGNATURE_PEN_WIDTHS, value.strokeWidth))
      errors.push(`${where} has an unknown pen width.`)
    return errors
  }
  if (value.kind === 'typed') {
    const errors = vectorArtErrors(value.art, where)
    if (isPlainObject(value.art) && value.art.paint !== 'fill')
      errors.push(`${where} is typed and needs filled art.`)
    if (!isText(value.fontId)) errors.push(`${where} needs a font.`)
    if (!isNonBlankText(value.text)) errors.push(`${where} needs its text.`)
    return errors
  }
  return [`${where} has an unknown kind.`]
}

/** The errors of one signature; empty when valid. */
export function signatureErrors(value: unknown, where = 'A signature'): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (!isSafeId(value.id)) errors.push(`${where} needs an id.`)
  if (!isNonBlankText(value.name)) errors.push(`${where} needs a name.`)
  if (!isColor(value.color)) errors.push(`${where} needs a color as #rrggbb.`)
  errors.push(...signatureMarkErrors(value.signature, `${where}, signature`))
  if (value.initials !== null)
    errors.push(...signatureMarkErrors(value.initials, `${where}, initials`))
  return errors
}

/** The signature, or null when the value is not a valid one. */
export function parseSignature(value: unknown): PdfSignature | null {
  return signatureErrors(value).length ? null : (value as PdfSignature)
}

/** The errors of a list of signatures (each one, and ids used twice); empty when valid. */
export function signatureListErrors(value: unknown): string[] {
  if (!Array.isArray(value)) return ['The signatures must be a list.']
  const errors: string[] = []
  const ids = new Set<unknown>()
  value.forEach((signature: unknown, index) => {
    const where = `Signature ${index + 1}`
    errors.push(...signatureErrors(signature, where))
    if (!isPlainObject(signature)) return
    if (ids.has(signature.id)) errors.push(`${where} repeats an id.`)
    ids.add(signature.id)
  })
  return errors
}

/** The book, or null when the value is not one this build reads (wrong version or invalid). */
export function parseSignatureBook(value: unknown): PdfSignatureBook | null {
  if (!isPlainObject(value) || value.version !== PDF_SIGNATURES_VERSION) return null
  if (signatureListErrors(value.signatures).length) return null
  return value as unknown as PdfSignatureBook
}

/** The mark of a signature by role; null for initials it does not have. */
export function signatureMark(
  signature: PdfSignature,
  role: PdfSignatureMarkRole,
): PdfSignatureMark | null {
  return role === 'initials' ? signature.initials : signature.signature
}

/** A mark's width ÷ height (its art box, or its pixels), which a placement keeps. */
export function markAspect(mark: PdfSignatureMark): number {
  return mark.kind === 'image'
    ? mark.pixelWidth / mark.pixelHeight
    : mark.art.width / mark.art.height
}

/** The initials of a name: the first letter of each word in capitals ("Maria Keller": "MK"). */
export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((word) => (Array.from(word)[0] ?? '').toUpperCase())
    .join('')
}
