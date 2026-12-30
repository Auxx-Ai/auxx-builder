/**
 * What the Signatures dialog holds of the signature it has open, without React: a draft of the
 * signature with, per mark (signature, initials), the work of each way to make it (Draw, Type,
 * Image). Switching the way keeps the other ways' work until the dialog closes; the shown one is
 * what is saved. `draftSignature` is the signature a draft saves, which a new one has once it has a
 * name and a mark.
 *
 * Also here: the saved art of a drawn mark turned back into strokes of the drawing field, the
 * Threshold slider's direction, the question an import asks before it replaces signatures, and
 * the rows of the dialog's sidebar.
 */
import type { Point2 } from '../../../geometry/vec2'
import { PDF_SIGNATURE_MARK_ROLES, type PdfSignatureMarkRole } from '../../model/stamp'
import { DEFAULT_SIGNATURE_PEN_WIDTH, drawnArt, signaturePenWidthPx } from '../make/draw'
import { DEFAULT_SIGNATURE_FONT_ID } from '../make/fonts'
import {
  SIGNATURE_IMAGE_DEFAULT_THRESHOLD,
  SIGNATURE_IMAGE_THRESHOLD_MAX,
  SIGNATURE_IMAGE_THRESHOLD_MIN,
  type SignaturePixels,
} from '../make/image'
import { type SignatureFont, signatureLine, typedArt } from '../make/type'
import {
  DEFAULT_SIGNATURE_COLOR,
  initialsOf,
  type PdfFillArt,
  type PdfSignature,
  type PdfSignatureBook,
  type PdfSignatureMark,
  type PdfSignaturePenWidth,
  type PdfStrokeArt,
  signatureErrors,
} from '../model'

/** The ways to make a mark, as the dialog's switch names them. */
export const SIGNATURE_METHODS = ['draw', 'type', 'image'] as const
export type SignatureMethod = (typeof SIGNATURE_METHODS)[number]

export const SIGNATURE_METHOD_LABELS: Readonly<Record<SignatureMethod, string>> = Object.freeze({
  draw: 'Draw',
  type: 'Type',
  image: 'Image',
})

export const SIGNATURE_ROLE_LABELS: Readonly<Record<PdfSignatureMarkRole, string>> = Object.freeze({
  signature: 'Signature',
  initials: 'Initials',
})

export const SIGNATURE_PEN_WIDTH_LABELS: Readonly<Record<PdfSignaturePenWidth, string>> =
  Object.freeze({ fine: 'Fine', medium: 'Medium', bold: 'Bold' })

/**
 * The two ink colors the dialog offers beside any color (document colors, they print; the blue is
 * the markup swatches' Blue).
 */
export const SIGNATURE_INK_COLORS: readonly { color: string; name: string }[] = [
  { color: DEFAULT_SIGNATURE_COLOR, name: 'Black' },
  { color: '#0000ff', name: 'Blue' },
]

/** The line under the fields: what a signature made here is, and is not. */
export const SIGNATURE_NOT_CERTIFIED_NOTE =
  'A picture of your signature. It does not certify the document.'

/** Why Done keeps the dialog open: work that cannot be saved without a name. */
export const SIGNATURE_NAME_NEEDED = 'Enter a name to save this signature.'

/**
 * The drawing field in its own pixels: strokes are kept in this box whatever size the field has on
 * screen, so a resized dialog changes nothing drawn. The pen's width is a fraction of the height
 * (`signaturePenWidthPx`).
 */
export const SIGNATURE_FIELD = Object.freeze({ width: 600, height: 200 })

/** Where the baseline guide lies, as a fraction of the field's height from the top. */
export const SIGNATURE_FIELD_BASELINE = 0.72

type DrawnMark = Extract<PdfSignatureMark, { kind: 'drawn' }>
type TypedMark = Extract<PdfSignatureMark, { kind: 'typed' }>
type ImageMark = Extract<PdfSignatureMark, { kind: 'image' }>

const METHOD_OF_KIND: Readonly<Record<PdfSignatureMark['kind'], SignatureMethod>> = {
  drawn: 'draw',
  typed: 'type',
  image: 'image',
}

/** One mark's work: the shown way, and what each way has made so far. */
export interface SignatureMarkWork {
  /** The way shown; its mark is the one saved. */
  method: SignatureMethod
  drawn: DrawnMark | null
  typed: TypedMark | null
  image: ImageMark | null
  /** Draw: the strokes in the field (`SIGNATURE_FIELD` pixels, y down), in the order drawn. */
  strokes: Point2[][]
  /** Draw: the Width. */
  penWidth: PdfSignaturePenWidth
  /** Type: the text as typed; null while it follows the name (for initials, its initials). */
  text: string | null
  /** Type: the chosen font. */
  fontId: string
  /** Image: the chosen picture as read, which the Threshold cleans again; null for a saved mark. */
  picture: SignaturePixels | null
  /** Image: the cleanup's threshold (`cleanSignaturePixels`: lower removes more). */
  threshold: number
}

/** The open signature as the dialog edits it. */
export interface SignatureDraft {
  id: string
  name: string
  color: string
  marks: Record<PdfSignatureMarkRole, SignatureMarkWork>
}

const emptyWork = (): SignatureMarkWork => ({
  method: 'draw',
  drawn: null,
  typed: null,
  image: null,
  strokes: [],
  penWidth: DEFAULT_SIGNATURE_PEN_WIDTH,
  text: null,
  fontId: DEFAULT_SIGNATURE_FONT_ID,
  picture: null,
  threshold: SIGNATURE_IMAGE_DEFAULT_THRESHOLD,
})

function workOfMark(mark: PdfSignatureMark | null): SignatureMarkWork {
  const work = emptyWork()
  if (!mark) return work
  work.method = METHOD_OF_KIND[mark.kind]
  if (mark.kind === 'drawn') {
    work.drawn = mark
    work.penWidth = mark.strokeWidth
    work.strokes = artFieldStrokes(mark.art, mark.strokeWidth)
  } else if (mark.kind === 'typed') {
    work.typed = mark
    work.text = mark.text
    work.fontId = mark.fontId
  } else work.image = mark
  return work
}

/**
 * A new signature's draft: named after the PDF author when one is set (G6), black, nothing made.
 * It is in no book until `draftSignature` gives a signature.
 */
export function newSignatureDraft(id: string, authorName: string | null): SignatureDraft {
  return {
    id,
    name: authorName?.trim() ?? '',
    color: DEFAULT_SIGNATURE_COLOR,
    marks: { signature: emptyWork(), initials: emptyWork() },
  }
}

/** The draft of a saved signature: each mark's way and work are its saved mark's. */
export function draftFromSignature(signature: PdfSignature): SignatureDraft {
  return {
    id: signature.id,
    name: signature.name,
    color: signature.color,
    marks: {
      signature: workOfMark(signature.signature),
      initials: workOfMark(signature.initials),
    },
  }
}

/** The mark of the shown way; null while that way has made nothing. */
export function shownMark(work: SignatureMarkWork): PdfSignatureMark | null {
  return work.method === 'draw' ? work.drawn : work.method === 'type' ? work.typed : work.image
}

/**
 * The signature the draft saves, or null while it cannot be saved (no name, or no signature mark
 * yet). Initials are the shown way's mark, so an empty way saves none. A signature always has its
 * signature mark: while the shown way is empty, the mark `saved` has stays.
 */
export function draftSignature(
  draft: SignatureDraft,
  saved: PdfSignature | null = null,
): PdfSignature | null {
  const name = draft.name.trim()
  const mark = shownMark(draft.marks.signature) ?? saved?.signature ?? null
  if (!name || !mark) return null
  const signature: PdfSignature = {
    id: draft.id,
    name,
    color: draft.color,
    signature: mark,
    initials: shownMark(draft.marks.initials),
  }
  return signatureErrors(signature).length ? null : signature
}

/** Whether two signatures are saved as the same text (nothing to write then). */
export const sameSignature = (a: PdfSignature | null, b: PdfSignature | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

/**
 * Why Done must not close yet, or null: the draft holds work (a mark, or a saved signature being
 * edited) that a blank name keeps from being saved. A new draft with nothing made is discarded
 * without a word.
 */
export function draftRefusal(draft: SignatureDraft, saved: PdfSignature | null): string | null {
  if (draft.name.trim()) return null
  const made =
    saved !== null || PDF_SIGNATURE_MARK_ROLES.some((role) => shownMark(draft.marks[role]) !== null)
  return made ? SIGNATURE_NAME_NEEDED : null
}

const withWork = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  change: Partial<SignatureMarkWork>,
): SignatureDraft => ({
  ...draft,
  marks: { ...draft.marks, [role]: { ...draft.marks[role], ...change } },
})

/** Shows another way for a mark; every way's work stays. */
export const showMethod = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  method: SignatureMethod,
): SignatureDraft => withWork(draft, role, { method })

/** Sets the ink color (`#rrggbb`, saved lowercase); anything else leaves the draft as it was. */
export function setDraftColor(draft: SignatureDraft, color: string): SignatureDraft {
  const lower = color.toLowerCase()
  return /^#[0-9a-f]{6}$/.test(lower) ? { ...draft, color: lower } : draft
}

/** Removes the initials: all their work is dropped and they start empty again. */
export const removeInitials = (draft: SignatureDraft): SignatureDraft => ({
  ...draft,
  marks: { ...draft.marks, initials: emptyWork() },
})

// Type

/** The text a typed mark starts with: the name, for initials its initials. */
export const defaultTypeText = (role: PdfSignatureMarkRole, name: string): string =>
  role === 'initials' ? initialsOf(name) : name

/** The Type field's text for a mark. */
export const typeText = (draft: SignatureDraft, role: PdfSignatureMarkRole): string =>
  draft.marks[role].text ?? defaultTypeText(role, draft.name)

/**
 * Sets the name. A mark's typed text that still equals the old name (for initials, its initials)
 * follows the new one; text the user changed stays. The typed marks' outlines are made again by
 * `settleTypedMarks`.
 */
export function renameDraft(draft: SignatureDraft, name: string): SignatureDraft {
  const follow = (role: PdfSignatureMarkRole): SignatureMarkWork => {
    const work = draft.marks[role]
    if (work.text === null) return work
    return signatureLine(work.text) === signatureLine(defaultTypeText(role, draft.name))
      ? { ...work, text: null }
      : work
  }
  return { ...draft, name, marks: { signature: follow('signature'), initials: follow('initials') } }
}

export const setTypeText = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  text: string,
): SignatureDraft => withWork(draft, role, { text })

export const setTypeFont = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  fontId: string,
): SignatureDraft => withWork(draft, role, { fontId })

/** Whether a mark's typed outlines are those of its text and font now. */
function typedIsCurrent(draft: SignatureDraft, role: PdfSignatureMarkRole): boolean {
  const work = draft.marks[role]
  const line = signatureLine(typeText(draft, role))
  if (!line) return work.typed === null
  return work.typed?.text === line && work.typed.fontId === work.fontId
}

/**
 * Whether the fonts are needed now: the mark on show is typed, or a typed mark that is saved has
 * to follow a changed name. False for a dialog that shows no Type tab, so nothing loads then.
 */
export function needsSignatureFonts(draft: SignatureDraft, shown: PdfSignatureMarkRole): boolean {
  return (
    draft.marks[shown].method === 'type' ||
    PDF_SIGNATURE_MARK_ROLES.some(
      (role) => draft.marks[role].method === 'type' && !typedIsCurrent(draft, role),
    )
  )
}

/**
 * The draft with the typed marks on show made from their text and font again where they differ
 * (the text or the font changed, or the name a text follows). A mark whose font is not loaded yet
 * (`fontOf` answers null) waits; blank text, or text without ink, leaves no typed mark. Answers
 * the same draft when nothing changes.
 */
export function settleTypedMarks(
  draft: SignatureDraft,
  fontOf: (fontId: string) => SignatureFont | null,
  makeArt: (font: SignatureFont, text: string) => PdfFillArt | null = typedArt,
): SignatureDraft {
  let next = draft
  for (const role of PDF_SIGNATURE_MARK_ROLES) {
    const work = draft.marks[role]
    if (work.method !== 'type' || typedIsCurrent(draft, role)) continue
    const line = signatureLine(typeText(draft, role))
    let typed: TypedMark | null = null
    if (line) {
      const font = fontOf(work.fontId)
      if (!font) continue
      const art = makeArt(font, line)
      typed = art ? { kind: 'typed', art, fontId: work.fontId, text: line } : null
    }
    if (typed !== work.typed) next = withWork(next, role, { typed })
  }
  return next
}

// Draw

const roundPx = (value: number): number => Math.round(value * 100) / 100

/** Strokes of the field as one SVG path `d` (a tap is a zero-length line: a dot with round caps). */
export function strokesSvgPath(strokes: readonly (readonly Point2[])[]): string {
  let d = ''
  for (const stroke of strokes) {
    if (!stroke.length) continue
    stroke.forEach((p, i) => {
      d += `${i === 0 ? 'M' : 'L'}${roundPx(p.x)} ${roundPx(p.y)}`
    })
    if (stroke.length === 1) d += `L${roundPx(stroke[0].x)} ${roundPx(stroke[0].y)}`
  }
  return d
}

/** The longest step between the points of a stroke taken from saved art, field pixels. */
const RESTORED_STROKE_STEP_PX = 1

/**
 * Saved drawn art as strokes of the field, so Undo stroke and more strokes work on a saved mark.
 * The art is scaled until its pen is as wide as the Width draws in the field (the size it was
 * drawn at; smaller where it would not fit) and centered: the crop to the ink lost where it lay.
 * Points are added along each path, a pixel apart at most, as making the art again smooths the
 * strokes and would round the corners of the few points that were saved.
 */
export function artFieldStrokes(
  art: PdfStrokeArt,
  penWidth: PdfSignaturePenWidth,
  field: Readonly<{ width: number; height: number }> = SIGNATURE_FIELD,
): Point2[][] {
  if (!(art.width > 0) || !(art.height > 0) || !(art.strokeWidth > 0)) return []
  const scale = Math.min(
    signaturePenWidthPx(penWidth, field.height) / art.strokeWidth,
    field.width / art.width,
    field.height / art.height,
  )
  const left = (field.width - art.width * scale) / 2
  const top = (field.height - art.height * scale) / 2
  const strokes: Point2[][] = []
  for (const path of art.paths) {
    const stroke: Point2[] = []
    for (let i = 0; i + 1 < path.length; i += 2) {
      const point = { x: left + path[i] * scale, y: top + (art.height - path[i + 1]) * scale }
      const last = stroke.at(-1)
      if (last) {
        const distance = Math.hypot(point.x - last.x, point.y - last.y)
        if (distance === 0) continue
        const steps = Math.ceil(distance / RESTORED_STROKE_STEP_PX)
        for (let step = 1; step < steps; step++)
          stroke.push({
            x: last.x + ((point.x - last.x) * step) / steps,
            y: last.y + ((point.y - last.y) * step) / steps,
          })
      }
      stroke.push(point)
    }
    if (stroke.length) strokes.push(stroke)
  }
  return strokes
}

/**
 * Sets a mark's strokes and Width: the drawn mark is their art (`drawnArt` at the Width's pen), or
 * none without ink.
 */
export function setStrokes(
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  strokes: Point2[][],
  penWidth: PdfSignaturePenWidth = draft.marks[role].penWidth,
): SignatureDraft {
  const art = drawnArt(strokes, signaturePenWidthPx(penWidth, SIGNATURE_FIELD.height))
  return withWork(draft, role, {
    strokes,
    penWidth,
    drawn: art ? { kind: 'drawn', art, strokeWidth: penWidth } : null,
  })
}

/** A finished stroke is added and the mark made again. */
export const addStroke = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  stroke: Point2[],
): SignatureDraft =>
  stroke.length ? setStrokes(draft, role, [...draft.marks[role].strokes, stroke]) : draft

/** Undo stroke: the last stroke is taken away. */
export const undoStroke = (draft: SignatureDraft, role: PdfSignatureMarkRole): SignatureDraft =>
  draft.marks[role].strokes.length
    ? setStrokes(draft, role, draft.marks[role].strokes.slice(0, -1))
    : draft

/** Clear: the field starts over. */
export const clearStrokes = (draft: SignatureDraft, role: PdfSignatureMarkRole): SignatureDraft =>
  setStrokes(draft, role, [])

/** Width: every stroke is drawn with the new pen. */
export const setPenWidth = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  penWidth: PdfSignaturePenWidth,
): SignatureDraft => setStrokes(draft, role, draft.marks[role].strokes, penWidth)

// Image

/** A chosen picture: kept for the Threshold to clean again. */
export const setPicture = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  picture: SignaturePixels,
): SignatureDraft => withWork(draft, role, { picture })

export const setThreshold = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  threshold: number,
): SignatureDraft => withWork(draft, role, { threshold })

/** The cleaned picture as the image mark, or none when the cleanup left no ink. */
export const setImageMark = (
  draft: SignatureDraft,
  role: PdfSignatureMarkRole,
  image: ImageMark | null,
): SignatureDraft => withWork(draft, role, { image })

/**
 * The Threshold slider's value for a cleanup threshold, and back (the same sum both ways). The
 * cleanup removes more at a LOWER threshold; the slider is turned, so moving it right removes more
 * of the background.
 */
export function sliderThreshold(value: number): number {
  const clamped = Math.min(
    Math.max(value, SIGNATURE_IMAGE_THRESHOLD_MIN),
    SIGNATURE_IMAGE_THRESHOLD_MAX,
  )
  return SIGNATURE_IMAGE_THRESHOLD_MIN + SIGNATURE_IMAGE_THRESHOLD_MAX - clamped
}

// Import

/** What an import asks before it replaces saved signatures (`importConflicts`). */
export interface ImportReplaceQuestion {
  title: string
  description: string
  /** Replaces the listed signatures with the file's. */
  confirmText: string
  /** Keeps the saved ones and adds only the others. */
  alternateText: string
  /** The ids the confirm replaces. */
  replaceIds: string[]
}

export function importReplaceQuestion(conflicts: readonly PdfSignature[]): ImportReplaceQuestion {
  const one = conflicts.length === 1
  const names = conflicts.map((signature) => signature.name).join(', ')
  return {
    title: one ? `Replace ${conflicts[0].name}?` : `Replace ${conflicts.length} signatures?`,
    description: `${
      one
        ? 'This signature is saved here and differs'
        : 'These signatures are saved here and differ'
    } in the file: ${names}. Replacing cannot be undone; signatures already placed on pages stay as they are.`,
    confirmText: 'Replace',
    alternateText: one ? 'Keep the saved one' : 'Keep the saved ones',
    replaceIds: conflicts.map((signature) => signature.id),
  }
}

/** What the list says after an import: how many signatures came in and how many it replaced. */
export function importSummary(added: number, replaced: number, kept: number): string {
  const count = (n: number) => (n === 1 ? '1 signature' : `${n} signatures`)
  const parts: string[] = []
  if (added) parts.push(`added ${count(added)}`)
  if (replaced) parts.push(`replaced ${count(replaced)}`)
  if (kept) parts.push(`kept ${count(kept)} as saved`)
  if (!parts.length) return 'The file holds nothing new.'
  const text = parts.join(', ')
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}

// Sidebar

/** The sidebar's name for a signature not saved yet. */
export const NEW_SIGNATURE_LABEL = 'New signature'

/** One row of the dialog's sidebar: a saved signature, or the new one not saved yet. */
export interface SignatureSidebarRow {
  id: string
  name: string
  /** It has initials (the row's "initials" mark). */
  initials: boolean
  /** The new signature being made, in no book until it has a name and a mark. */
  unsaved: boolean
}

/** The saved signatures in their order, then `pendingId` while the book does not have it. */
export function signatureSidebarRows(
  book: PdfSignatureBook,
  pendingId: string | null,
): SignatureSidebarRow[] {
  const rows = book.signatures.map((signature) => ({
    id: signature.id,
    name: signature.name,
    initials: !!signature.initials,
    unsaved: false,
  }))
  if (pendingId && !rows.some((row) => row.id === pendingId))
    rows.push({ id: pendingId, name: NEW_SIGNATURE_LABEL, initials: false, unsaved: true })
  return rows
}

/**
 * The row on show: `selected` while the sidebar lists it, else the first row (a signature deleted
 * meanwhile, here or in another tab), else none; none too with nothing selected (`null`: the root
 * crumb cleared it, or the book was empty).
 */
export function shownSignatureRow(
  rows: readonly SignatureSidebarRow[],
  selected: string | null,
): SignatureSidebarRow | null {
  // Nothing selected (the root crumb, TD15): none; a selected row gone: the first.
  if (selected === null) return null
  return rows.find((row) => row.id === selected) ?? rows[0] ?? null
}

/** The row checked after row `id` is deleted: the next one, else the one before, else none. */
export function signatureAfterDelete(
  rows: readonly SignatureSidebarRow[],
  id: string,
): string | null {
  const index = rows.findIndex((row) => row.id === id)
  if (index < 0) return rows[0]?.id ?? null
  return (rows[index + 1] ?? rows[index - 1])?.id ?? null
}
