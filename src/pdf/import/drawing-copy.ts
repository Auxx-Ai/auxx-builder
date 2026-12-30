/**
 * The derived drawing copy (PDF-4 plan; brief decision 5, `P4-d`): the source PDF minus the
 * annotations the import turned into markups, written once per import with pdf-lib and kept in the
 * asset store as `source.drawingAssetId`. Tiles and linework read it (the session opens the
 * document's reader on it, `pdfDrawingAssetId`), so an imported annotation is drawn once, as its
 * markup, and snapping takes it as a markup rather than as linework. The file's other annotations
 * stay drawn. Export and `.auxx` keep using the original bytes (`source.assetId`).
 *
 * What leaves a page with an imported annotation:
 * - the annotation itself (`markup.imported.annotationRef`);
 * - its `/Popup` and every popup whose `/Parent` it is (never drawn, but kept tidy);
 * - its replies: annotations whose `/IRT` points at a removed one with `/RT /R` or no `/RT` (the
 *   import keeps them as the markup's comments), replies of replies included;
 * - the other annotations with its `/AuxxId` (a count's points), and every `/AuxxDerived`
 *   annotation (zones written as polygons: their records draw them).
 *
 * The copy is deterministic (no metadata update), so writing it again from the same source and the
 * same imported annotations gives the same asset id: a copy missing from the store (an `.auxx`
 * restore carries only the original) is rebuilt by `drawingCopyBytes` under the same id.
 *
 * **Owned forms** (form authoring, FA18, `FA-b`): once a document's form is adopted
 * (`records.form`), Auxx draws its fields, so its pages are drawn from a copy without any widget
 * (`withoutWidgets`). That copy is derived when the reader opens (`drawingCopyBytes`), not saved:
 * the reader's key (`pdfDrawingKey`) changes with adoption, so adopting opens the reader on the copy
 * without widgets and undoing it goes back to the one with them.
 */
import { PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from 'pdf-lib'
import { AUXX_DERIVED_KEY, AUXX_ID_KEY } from './auxx-data-format'
import type { PdfDocument, PdfSource } from '../model/document'
import { parseAnnotationRef } from '../model/imported'
import type { PdfMarkup } from '../model/markup'

/** The asset id the document's pages are drawn from: the drawing copy when there is one. */
export const pdfDrawingAssetId = (source: Pick<PdfSource, 'assetId' | 'drawingAssetId'>): string =>
  source.drawingAssetId ?? source.assetId

/**
 * The key of the bytes the document's pages are drawn from (the session's reader): the drawing
 * asset, marked when the form is owned (drawn without widgets).
 */
export const pdfDrawingKey = (document: Pick<PdfDocument, 'source' | 'records'>): string =>
  `${pdfDrawingAssetId(document.source)}${document.records.form ? '#owned-form' : ''}`

/** The saved references of the imported markups, unique, in record order. */
export function importedAnnotationRefs(markups: readonly PdfMarkup[]): string[] {
  const refs = new Set<string>()
  for (const markup of markups) if (markup.imported) refs.add(markup.imported.annotationRef)
  return [...refs]
}

const refKey = (ref: PDFRef): string => `${ref.objectNumber} ${ref.generationNumber} R`

/** An annotation's `/AuxxId`, or null. */
export function auxxIdOf(dict: PDFDict): string | null {
  const value = dict.lookup(PDFName.of(AUXX_ID_KEY))
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : null
}

/** Whether an annotation is `/AuxxDerived true` (written for a record, not a markup). */
export function isAuxxDerived(dict: PDFDict): boolean {
  const value = dict.lookup(PDFName.of(AUXX_DERIVED_KEY))
  return value instanceof PDFBool && value.asBoolean()
}

/** Whether an annotation dictionary is a form widget (`/Subtype /Widget`). */
const isWidget = (dict: PDFDict): boolean => {
  const subtype = dict.lookup(PDFName.of('Subtype'))
  return subtype instanceof PDFName && subtype.decodeText() === 'Widget'
}

/**
 * The source `bytes` without the annotations at `annotationRefs` (saved references,
 * `"12 0 R"`), their popups and their replies, and with `withoutWidgets` without any form widget
 * (an owned form, FA18). `null` when none of them is on a page of the file (nothing to leave out:
 * draw the source). Rejects when the file cannot be read (encrypted).
 */
export async function writeDrawingCopy(
  bytes: Uint8Array,
  annotationRefs: readonly string[],
  options: { withoutWidgets?: boolean } = {},
): Promise<Uint8Array | null> {
  if (!annotationRefs.some((ref) => parseAnnotationRef(ref)) && !options.withoutWidgets) return null
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  return removeImportedAnnotations(pdf, annotationRefs, options) ? pdf.save() : null
}

/**
 * Takes the annotations at `annotationRefs` (saved references, `"12 0 R"`), their popups and
 * replies (and with `withoutWidgets` every form widget) off the pages of `pdf`, a document loaded
 * with pdf-lib, as `writeDrawingCopy` does; true when anything was removed. Intake runs it on the
 * received volume before splitting it, so each sheet file is itself the drawing without the
 * annotations imported into its records (no drawing copy).
 */
export function removeImportedAnnotations(
  pdf: PDFDocument,
  annotationRefs: readonly string[],
  options: { withoutWidgets?: boolean } = {},
): boolean {
  const wanted = new Set<string>()
  for (const ref of annotationRefs) {
    const parsed = parseAnnotationRef(ref)
    if (parsed) wanted.add(`${parsed.objectNumber} ${parsed.generation} R`)
  }
  const withoutWidgets = !!options.withoutWidgets
  if (!wanted.size && !withoutWidgets) return false
  const { context } = pdf
  const pages = pdf.getPages().map((page) => {
    const annots = page.node.Annots()
    const entries = annots ? annots.asArray() : []
    return { page, entries }
  })

  // Every annotation reference on a page, with its dictionary.
  const dicts = new Map<string, PDFDict>()
  for (const { entries } of pages)
    for (const entry of entries)
      if (entry instanceof PDFRef) {
        const dict = context.lookupMaybe(entry, PDFDict)
        if (dict) dicts.set(refKey(entry), dict)
      }

  const removed = new Set<string>()
  for (const key of wanted) if (dicts.has(key)) removed.add(key)
  // Widgets listed by value (no reference) are dropped from `/Annots` below.
  let directWidgets = false
  if (withoutWidgets) {
    for (const [key, dict] of dicts) if (isWidget(dict)) removed.add(key)
    for (const { entries } of pages)
      for (const entry of entries)
        if (entry instanceof PDFDict && isWidget(entry)) directWidgets = true
  }
  if (!removed.size && !directWidgets) return false
  // A markup Auxx PDF wrote as several annotations (a count's points) carries one `/AuxxId` on each;
  // records written as annotations of their own (`/AuxxDerived`) are drawn by their records.
  const auxxIds = new Set<string>()
  for (const key of removed) {
    const id = auxxIdOf(dicts.get(key)!)
    if (id) auxxIds.add(id)
  }
  for (const [key, dict] of dicts) {
    const id = auxxIdOf(dict)
    if ((id && auxxIds.has(id)) || isAuxxDerived(dict)) removed.add(key)
  }

  const refOf = (dict: PDFDict, name: string): string | null => {
    const value = dict.get(PDFName.of(name))
    return value instanceof PDFRef ? refKey(value) : null
  }
  const nameOf = (dict: PDFDict, name: string): string | null => {
    const value = dict.lookup(PDFName.of(name))
    return value instanceof PDFName ? value.decodeText() : null
  }
  // Popups and replies of removed annotations, to a fixpoint (replies of replies).
  for (const key of [...removed]) {
    const popup = refOf(dicts.get(key)!, 'Popup')
    if (popup && dicts.has(popup)) removed.add(popup)
  }
  let grew = true
  while (grew) {
    grew = false
    for (const [key, dict] of dicts) {
      if (removed.has(key)) continue
      const subtype = nameOf(dict, 'Subtype')
      const parent = subtype === 'Popup' ? refOf(dict, 'Parent') : null
      const inReplyTo = refOf(dict, 'IRT')
      const isReply = inReplyTo !== null && (nameOf(dict, 'RT') ?? 'R') === 'R'
      if ((parent && removed.has(parent)) || (isReply && removed.has(inReplyTo))) {
        removed.add(key)
        const popup = refOf(dict, 'Popup')
        if (popup && dicts.has(popup)) removed.add(popup)
        grew = true
      }
    }
  }

  for (const { page, entries } of pages) {
    const kept = entries.filter(
      (entry) =>
        !(entry instanceof PDFRef && removed.has(refKey(entry))) &&
        !(withoutWidgets && entry instanceof PDFDict && isWidget(entry)),
    )
    if (kept.length === entries.length) continue
    // A new direct array: `/Annots` may be an indirect array shared by several pages.
    if (kept.length) page.node.set(PDFName.of('Annots'), context.obj(kept))
    else page.node.delete(PDFName.of('Annots'))
  }
  for (const key of removed) {
    const parsed = parseAnnotationRef(key)
    if (parsed) context.delete(PDFRef.of(parsed.objectNumber, parsed.generation))
  }
  return true
}

/** Where the drawing copy is kept: the asset store (`AssetStore.put`) or this tab. */
export type DrawingCopyKeeper = (bytes: Uint8Array) => Promise<unknown>

/**
 * Writes the drawing copy of `document` after an import from its source `bytes` and keeps it.
 * Returns the copy's asset id (SHA-256 hex, as `AssetStore.put` keys it) for
 * `source.drawingAssetId`, or `null` when no imported annotation is on a page (the source is drawn).
 */
export async function storeDrawingCopy(input: {
  bytes: Uint8Array
  markups: readonly PdfMarkup[]
  keep: (bytes: Uint8Array) => Promise<{ id: string }>
}): Promise<string | null> {
  const copy = await writeDrawingCopy(input.bytes, importedAnnotationRefs(input.markups))
  if (!copy) return null
  return (await input.keep(copy)).id
}

/**
 * Owned-form copies kept for this page, by the asset id of the bytes they were written from, least
 * recently used first: the copy is the same for the same file, so opening the document again
 * (another tab, the app mounted again, a reader the session let go) does not rewrite it with
 * pdf-lib. Not kept in the asset store: nothing saved names the copy, so the asset store's release
 * would drop it, and naming it would be a saved field (a schema step).
 */
const ownedFormCopies = new Map<string, Promise<Uint8Array>>()
/** Owned-form copies kept in memory: each is about the size of its file. */
export const OWNED_FORM_COPIES_KEPT = 2

/** Forgets the kept owned-form copies (tests). */
export function clearOwnedFormCopies(): void {
  ownedFormCopies.clear()
}

/** The copy of `base` (asset `assetId`, or null when not a stored file) without its widgets. */
function ownedFormCopy(base: Uint8Array, assetId: string | null): Promise<Uint8Array> {
  const write = () =>
    writeDrawingCopy(base, [], { withoutWidgets: true }).then(
      (copy) => copy ?? base,
      () => base,
    )
  if (!assetId) return write()
  let copy = ownedFormCopies.get(assetId)
  if (copy) ownedFormCopies.delete(assetId)
  else copy = write()
  ownedFormCopies.set(assetId, copy)
  for (const key of ownedFormCopies.keys()) {
    if (ownedFormCopies.size <= OWNED_FORM_COPIES_KEPT) break
    ownedFormCopies.delete(key)
  }
  // Each caller gets its own bytes: a reader may hand them to pdf.js's worker, which detaches them.
  return copy.then((bytes) => bytes.slice())
}

/**
 * The bytes the document's pages are drawn from (the session's reader opens them, keyed by
 * `pdfDrawingKey`):
 * - no drawing copy: the source;
 * - the copy when `bytesOf` has it;
 * - otherwise the copy written again from the source and the imported markups, handed to `keep`
 *   (the same id when nothing changed since the import); the source when that fails;
 * - with an owned form, that without its widgets (derived, never kept in the store; kept in memory
 *   for this page by the asset id it was written from; the bytes with them when the file cannot be
 *   written).
 *
 * `null` when the source is missing too.
 */
export async function drawingCopyBytes(input: {
  document: Pick<PdfDocument, 'source' | 'records'>
  bytesOf: (assetId: string) => Promise<Uint8Array | null>
  keep?: DrawingCopyKeeper
}): Promise<Uint8Array | null> {
  const base = await drawingBaseBytes(input)
  if (!base) return null
  if (!input.document.records.form) return base.bytes
  return ownedFormCopy(base.bytes, base.assetId)
}

/** The drawn file's bytes, with the asset id they are stored as (null for a fallback). */
async function drawingBaseBytes(input: {
  document: Pick<PdfDocument, 'source' | 'records'>
  bytesOf: (assetId: string) => Promise<Uint8Array | null>
  keep?: DrawingCopyKeeper
}): Promise<{ bytes: Uint8Array; assetId: string | null } | null> {
  const { source, records } = input.document
  if (source.drawingAssetId) {
    const drawn = await input.bytesOf(source.drawingAssetId).catch(() => null)
    if (drawn) return { bytes: drawn, assetId: source.drawingAssetId }
  }
  const original = await input.bytesOf(source.assetId)
  if (!original) return null
  if (!source.drawingAssetId) return { bytes: original, assetId: source.assetId }
  try {
    const copy = await writeDrawingCopy(original, importedAnnotationRefs(records.markups))
    // Written as the import wrote it: the drawing copy's id (module comment).
    if (!copy) return { bytes: original, assetId: null }
    await input.keep?.(copy).catch(() => {})
    return { bytes: copy, assetId: source.drawingAssetId }
  } catch {
    return { bytes: original, assetId: null }
  }
}
