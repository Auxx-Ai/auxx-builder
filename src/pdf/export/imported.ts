/**
 * Export of imported markups (brief decisions 3 and 4, `P4-e`). The source file still holds every
 * annotation the import turned into a markup, so an export first takes them off the exported pages
 * (with their popups and replies) and then writes each markup once:
 *
 * - **Untouched** (`editedSinceImport` false): the source annotation dictionary itself, unchanged,
 *   with its appearance; its popups, and its replies while the markup's comments and status are as
 *   imported (else our replies). What the markup changed without an edit is written into that
 *   dictionary only where it differs: Locked, the layer's `/OC`, the group keys and the custom
 *   column values (`outside-state`, below and `export-pdf.ts`).
 * - **Edited**: our annotation (`annotations.ts`) with the source `/NM` and the kept keys of
 *   `imported.extra` our annotation does not set; `/RC` is dropped when the text or the measured
 *   value changed (`TEXT_DEPENDENT_EXTRA_KEYS`).
 * - **Deleted**: not written; its source annotation is left out with its popups and replies.
 *
 * Which annotations the import took is read again from the source (`planPdfImport` on the same
 * file, the import being a pure function of it), so a markup deleted since the import is known
 * too; the plan also gives each markup as imported (comments, status, layer, text) to compare.
 * On a page subset the pages are copied (`structure.ts`) after the imported annotations are taken
 * off, and untouched annotations are copied into the new file by the same copier without `/P`,
 * popups' `/Parent` and `/IRT` pointing back into the source (rewired to the copies).
 */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  type PDFObjectCopier,
  PDFObjectParser,
  type PDFObject,
  type PDFPage,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib'
import { readDocumentAnnotations } from '../../integrations/pdf/annotations'
import { auxxIdOf, isAuxxDerived } from '../import/drawing-copy'
import { TEXT_DEPENDENT_EXTRA_KEYS } from '../import/extra'
import { planPdfImport } from '../import/import'
import type { PdfDocument } from '../model/document'
import { parseAnnotationRef } from '../model/imported'
import { DEFAULT_MARKUP_LAYER_ID, markupText, type PdfMarkup } from '../model/markup'
import { isMeasurementMarkup, wholeMeasureValue } from '../measure/scale'
import type { AnnotationCarry } from './annotations'
import { measurementContents } from './measurements'

type PdfLib = Parameters<typeof readDocumentAnnotations>[0]

export const refKey = (ref: PDFRef): string => `${ref.objectNumber} ${ref.generationNumber} R`

const N = (name: string) => PDFName.of(name)

/** The dictionary at `ref` (not a stream), or null. */
export function dictAt(context: PDFDocument['context'], ref: PDFRef): PDFDict | null {
  const value = context.lookup(ref)
  return value instanceof PDFDict ? value : null
}

/** A saved annotation reference as a `PDFRef`, or null. */
function savedRef(ref: string): PDFRef | null {
  const parsed = parseAnnotationRef(ref)
  return parsed ? PDFRef.of(parsed.objectNumber, parsed.generation) : null
}

/** What leaves a page with an imported annotation and comes back with it while untouched. */
interface Dependents {
  /** Its popups (`/Popup`, and popups whose `/Parent` it is). */
  popups: PDFRef[]
  /** Its replies (`/IRT` with `/RT /R` or no `/RT`), replies of replies, and their popups. */
  replies: PDFRef[]
}

/** The source's imported annotations for one export (`readImportedSource`). */
export interface ImportedSource {
  original: PDFDocument
  /** Each imported markup as the import makes it from the source, by annotation ref. */
  planned: ReadonlyMap<string, PdfMarkup>
  /** Every annotation the import takes: planned and the document's imported markups. */
  importedRefs: ReadonlySet<string>
  /** Filled by `stripImportedAnnotations`, by annotation ref. */
  dependents: Map<string, Dependents>
}

/**
 * The imported annotations of the source, or null when the document has no imported state
 * (never imported and no imported markup). Read before the pages are changed.
 */
export function readImportedSource(
  lib: PdfLib,
  original: PDFDocument,
  document: PdfDocument,
): ImportedSource | null {
  const current = document.records.markups.filter((markup) => markup.imported)
  if (!document.importedAt && !current.length) return null
  const planned = new Map<string, PdfMarkup>()
  if (document.importedAt)
    try {
      let next = 0
      const plan = planPdfImport(document, readDocumentAnnotations(lib, original), {
        now: new Date(document.importedAt),
        newId: () => `planned-${next++}`,
      })
      // Links not imported yet (a document imported before PDF-5) stay on their pages.
      for (const markup of plan.markups)
        if (markup.imported && (markup.kind !== 'link' || document.linksImportedAt))
          planned.set(markup.imported.annotationRef, markup)
    } catch {
      // The plan is a comparison aid: without it only the current imported markups are known.
    }
  const importedRefs = new Set(planned.keys())
  for (const markup of current) if (markup.imported) importedRefs.add(markup.imported.annotationRef)
  return { original, planned, importedRefs, dependents: new Map() }
}

const nameOf = (dict: PDFDict, key: string): string | null => {
  const value = dict.lookup(N(key))
  return value instanceof PDFName ? value.decodeText() : null
}
const refOf = (dict: PDFDict, key: string): string | null => {
  const value = dict.get(N(key))
  return value instanceof PDFRef ? refKey(value) : null
}

/**
 * Takes the imported annotations, their popups and replies off the source pages at
 * `sourceIndexes` (a new direct `/Annots`: the array may be shared), and records each imported
 * annotation's dependents. The objects stay in the file for the untouched markups. Form widgets
 * always stay on their pages (PDF forms plan, "Export and Save").
 */
export function stripImportedAnnotations(
  source: ImportedSource,
  sourceIndexes: Iterable<number>,
): void {
  const { original, importedRefs, dependents } = source
  const { context } = original
  const pages = original.getPages()
  for (const index of new Set(sourceIndexes)) {
    const page = pages[index]
    const annots = page?.node.Annots()
    if (!page || !annots) continue
    const entries = annots.asArray()
    const order = new Map<string, number>()
    const refs = new Map<string, PDFRef>()
    const dicts = new Map<string, PDFDict>()
    entries.forEach((entry, position) => {
      if (!(entry instanceof PDFRef)) return
      const dict = dictAt(context, entry)
      if (!dict) return
      const key = refKey(entry)
      if (order.has(key)) return
      order.set(key, position)
      refs.set(key, entry)
      dicts.set(key, dict)
    })
    // Form widgets are never imported (they belong to the form's fields), whatever a saved
    // reference or an `/AuxxId` says.
    for (const [key, dict] of dicts) if (nameOf(dict, 'Subtype') === 'Widget') dicts.delete(key)
    const imported = [...dicts.keys()].filter((key) => importedRefs.has(key))
    if (!imported.length) continue

    const popupsOf = new Map<string, string[]>()
    const repliesOf = new Map<string, string[]>()
    const push = (map: Map<string, string[]>, at: string, key: string) =>
      map.set(at, [...(map.get(at) ?? []), key])
    for (const [key, dict] of dicts) {
      if (nameOf(dict, 'Subtype') === 'Popup') {
        const parent = refOf(dict, 'Parent')
        if (parent) push(popupsOf, parent, key)
        continue
      }
      const target = refOf(dict, 'IRT')
      if (target && (nameOf(dict, 'RT') ?? 'R') === 'R' && !importedRefs.has(key))
        push(repliesOf, target, key)
    }
    const popupsFor = (key: string): string[] => {
      const list = new Set(popupsOf.get(key) ?? [])
      const own = refOf(dicts.get(key) as PDFDict, 'Popup')
      if (own && dicts.has(own) && !importedRefs.has(own)) list.add(own)
      return [...list]
    }
    const removed = new Set<string>()
    const byOrder = (a: string, b: string) => (order.get(a) ?? 0) - (order.get(b) ?? 0)
    for (const key of imported) {
      removed.add(key)
      const popups = popupsFor(key)
      const replies: string[] = []
      const stack = [...(repliesOf.get(key) ?? [])]
      while (stack.length) {
        const reply = stack.shift() as string
        if (replies.includes(reply) || reply === key) continue
        replies.push(reply, ...popupsFor(reply))
        stack.push(...(repliesOf.get(reply) ?? []))
      }
      for (const dependent of [...popups, ...replies]) removed.add(dependent)
      dependents.set(key, {
        popups: popups.sort(byOrder).map((k) => refs.get(k) as PDFRef),
        replies: [...new Set(replies)].sort(byOrder).map((k) => refs.get(k) as PDFRef),
      })
    }
    // What Auxx PDF wrote with an imported annotation: the other annotations of its markup (one
    // `/AuxxId`) and annotations written for records (`/AuxxDerived`).
    const auxxIds = new Set<string>()
    for (const key of imported) {
      const id = auxxIdOf(dicts.get(key) as PDFDict)
      if (id) auxxIds.add(id)
    }
    for (const [key, dict] of dicts) {
      const id = auxxIdOf(dict)
      if ((id && auxxIds.has(id)) || isAuxxDerived(dict)) removed.add(key)
    }
    const kept = entries.filter((entry) => !(entry instanceof PDFRef && removed.has(refKey(entry))))
    if (kept.length) page.node.set(N('Annots'), context.obj(kept))
    else page.node.delete(N('Annots'))
  }
}

/** Whether the markup's comments and status are as the import made them (its replies stand). */
export function repliesAsImported(markup: PdfMarkup, planned: PdfMarkup | undefined): boolean {
  if (!planned || planned.statusId !== markup.statusId) return false
  if (planned.comments.length !== markup.comments.length) return false
  return planned.comments.every((comment, index) => {
    const other = markup.comments[index]
    return (
      comment.author === other.author &&
      comment.text === other.text &&
      comment.createdAt === other.createdAt
    )
  })
}

/** Keys that point into the source file's structure; rewired or left out on a copy. */
const STRUCTURE_KEYS = ['P', 'Popup', 'Parent', 'IRT'] as const

/**
 * Places source annotations of untouched markups in the export file: the same objects when the
 * file is the source itself (`whole`), copies otherwise.
 */
export class ImportedPlacer {
  /** `copier`: the export's one copier into `doc` (`structure.ts`); null when `whole`. */
  constructor(
    readonly source: ImportedSource,
    readonly doc: PDFDocument,
    readonly whole: boolean,
    private readonly copier: PDFObjectCopier | null = null,
  ) {}

  /** The markup's source annotation dictionary (in the source file), or null. */
  originalDict(markup: PdfMarkup): PDFDict | null {
    const ref = markup.imported ? savedRef(markup.imported.annotationRef) : null
    return ref ? dictAt(this.source.original.context, ref) : null
  }

  private copierOf(): PDFObjectCopier {
    if (!this.copier) throw new Error('A copied export needs its copier.')
    return this.copier
  }

  /** An object of the source in the export file (itself, or its copy). */
  carry<T extends PDFObject>(object: T): T {
    return this.whole ? object : this.copierOf().copy(object)
  }

  /**
   * Writes the source annotation of an untouched markup on `page` with its popups, and its replies
   * when `withReplies`. Returns its reference in the export file, or null when the source has none
   * (the caller writes the markup as edited).
   */
  place(markup: PdfMarkup, page: PDFPage, withReplies: boolean): PDFRef | null {
    const ref = markup.imported ? savedRef(markup.imported.annotationRef) : null
    if (!ref || !this.originalDict(markup)) return null
    const dependents = this.source.dependents.get(refKey(ref)) ?? { popups: [], replies: [] }
    const list = [ref, ...dependents.popups, ...(withReplies ? dependents.replies : [])]
    if (this.whole) {
      for (const item of list) page.node.addAnnot(item)
      return ref
    }
    const { original } = this.source
    const copies = new Map<string, PDFRef>()
    const pairs: [PDFDict, PDFDict][] = []
    for (const item of list) {
      const dict = dictAt(original.context, item)
      if (!dict) continue
      // Placeholders keep the keys where the source has them; set or removed after the copy.
      const clone = dict.clone()
      for (const key of STRUCTURE_KEYS) if (clone.has(N(key))) clone.set(N(key), PDFNull)
      const copy = this.copierOf().copy(clone)
      copy.set(N('P'), page.ref)
      const copied = this.doc.context.register(copy)
      copies.set(refKey(item), copied)
      pairs.push([dict, copy])
      page.node.addAnnot(copied)
    }
    for (const [dict, copy] of pairs)
      for (const key of ['Popup', 'Parent', 'IRT'] as const) {
        const target = refOf(dict, key)
        const mapped = target ? copies.get(target) : undefined
        // The markup's own `/IRT` (a group) is set again by the group pass.
        if (mapped) copy.set(N(key), mapped)
        else if (copy.get(N(key)) === PDFNull) copy.delete(N(key))
      }
    return copies.get(refKey(ref)) ?? null
  }

  /**
   * The source appearance of an untouched markup for a flattened export: its normal appearance
   * form and the matrix that fits it to `/Rect` (ISO 32000 §12.5.5); `hidden` for a hidden
   * annotation; null when it has none (drawn as ours).
   */
  originalAppearance(
    markup: PdfMarkup,
  ): { ref: PDFRef; matrix: [number, number, number, number, number, number] } | 'hidden' | null {
    const dict = this.originalDict(markup)
    if (!dict) return null
    const found = appearanceOnRect(this.source.original.context, dict)
    return found && found !== 'hidden'
      ? { ref: this.carry(found.ref), matrix: found.matrix }
      : found
  }
}

/**
 * An annotation's normal appearance form (the `/AS` state's for a state dictionary) and the matrix
 * that fits it to `/Rect` (ISO 32000 §12.5.5), to draw it into page content; `hidden` for a hidden
 * annotation; null when it has none. `context` holds the annotation.
 */
export function appearanceOnRect(
  context: PDFDocument['context'],
  dict: PDFDict,
): { ref: PDFRef; matrix: [number, number, number, number, number, number] } | 'hidden' | null {
  const flags = dict.lookup(N('F'))
  if (flags instanceof PDFNumber && flags.asNumber() & 2) return 'hidden'
  const ap = dict.lookup(N('AP'))
  if (!(ap instanceof PDFDict)) return null
  let normal = ap.get(N('N'))
  const resolved = normal instanceof PDFRef ? context.lookup(normal) : normal
  if (resolved instanceof PDFDict && !(resolved instanceof PDFStream)) {
    const state = dict.lookup(N('AS'))
    normal = state instanceof PDFName ? resolved.get(state) : undefined
  }
  if (!(normal instanceof PDFRef)) return null
  const looked = context.lookup(normal)
  const form = looked instanceof PDFStream ? looked : null
  const rect = numbers(dict.lookup(N('Rect')), 4)
  if (!form || !rect) return null
  const bbox = numbers(form.dict.lookup(N('BBox')), 4)
  if (!bbox) return null
  const m = numbers(form.dict.lookup(N('Matrix')), 6) ?? [1, 0, 0, 1, 0, 0]
  const corners = [
    [bbox[0], bbox[1]],
    [bbox[2], bbox[1]],
    [bbox[2], bbox[3]],
    [bbox[0], bbox[3]],
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
  const xs = corners.map((c) => c[0])
  const ys = corners.map((c) => c[1])
  const [tx0, ty0, tx1, ty1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  const [rx0, ry0, rx1, ry1] = [
    Math.min(rect[0], rect[2]),
    Math.min(rect[1], rect[3]),
    Math.max(rect[0], rect[2]),
    Math.max(rect[1], rect[3]),
  ]
  if (!(tx1 > tx0 && ty1 > ty0)) return null
  const sx = (rx1 - rx0) / (tx1 - tx0)
  const sy = (ry1 - ry0) / (ty1 - ty0)
  return {
    ref: normal,
    matrix: [sx, 0, 0, sy, rx0 - tx0 * sx, ry0 - ty0 * sy],
  }
}

/** The first `count` numbers of a PDF array, or null. */
function numbers(value: PDFObject | undefined, count: number): number[] | null {
  if (!(value instanceof PDFArray) || value.size() < count) return null
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    const item = value.lookup(i)
    if (!(item instanceof PDFNumber)) return null
    out.push(item.asNumber())
  }
  return out
}

/** `imported.extra` parsed into the export file's context; null when empty or unreadable. */
export function parseImportedExtra(doc: PDFDocument, extra: string): PDFDict | null {
  const bytes = new Uint8Array(extra.length)
  for (let i = 0; i < extra.length; i++) bytes[i] = extra.charCodeAt(i) & 0xff
  try {
    const parsed = PDFObjectParser.forBytes(bytes, doc.context).parseObject()
    return parsed instanceof PDFDict && parsed.keys().length ? parsed : null
  } catch {
    return null
  }
}

const PLAIN_TEXT_KINDS: readonly string[] = ['note', 'text-markup']

/**
 * Whether an edited imported markup's `/RC` no longer says what it shows: always for a text box or
 * callout (since rich text a style edit changes `/RC` too, and ours is written instead), for a
 * note or text markup when its text changed, for a measurement when its value changed; true when
 * the imported markup is unknown.
 */
export function textOrValueChanged(
  document: PdfDocument,
  markup: PdfMarkup,
  planned: PdfMarkup | undefined,
): boolean {
  if (markup.kind === 'text-box' || markup.kind === 'callout') return true
  if (PLAIN_TEXT_KINDS.includes(markup.kind))
    return !planned || planned.kind !== markup.kind || markupText(planned) !== markupText(markup)
  if (isMeasurementMarkup(markup)) {
    if (!planned || !isMeasurementMarkup(planned)) return true
    return (
      measurementContents(wholeMeasureValue(document, planned)) !==
      measurementContents(wholeMeasureValue(document, markup))
    )
  }
  return false
}

/** What an edited imported markup's new annotation keeps of its source (`/NM`, kept keys). */
export function editedCarry(
  doc: PDFDocument,
  document: PdfDocument,
  markup: PdfMarkup,
  planned: PdfMarkup | undefined,
): AnnotationCarry {
  const imported = markup.imported
  if (!imported) return {}
  const extra = parseImportedExtra(doc, imported.extra)
  if (extra && textOrValueChanged(document, markup, planned))
    for (const key of TEXT_DEPENDENT_EXTRA_KEYS) extra.delete(N(key))
  return { ...(imported.nm !== null ? { nm: imported.nm } : {}), extra }
}

/** A text value of a PDF object (strings, names and numbers), or null. */
export function textValue(value: PDFObject | undefined): string | null {
  if (value instanceof PDFString || value instanceof PDFHexString) return value.decodeText()
  if (value instanceof PDFName) return value.decodeText()
  if (value instanceof PDFNumber) return String(value.asNumber())
  return null
}

/** The `/NM` an exported annotation carries. */
export function annotationNm(dict: PDFDict, markup: PdfMarkup): string {
  return textValue(dict.lookup(N('NM'))) ?? markup.imported?.nm ?? markup.id
}

/** The Locked flag of a locked markup, set on the annotation when it lacks it. */
export function writeLocked(dict: PDFDict, markup: PdfMarkup): void {
  if (!markup.locked) return
  const flags = dict.lookup(N('F'))
  const value = flags instanceof PDFNumber ? flags.asNumber() : 0
  if (!(value & 128)) dict.set(N('F'), PDFNumber.of(value | 128))
}

/** The `/Name` of an optional content group (or `/OC` value), or null. */
function ocName(context: PDFDocument['context'], value: PDFObject | undefined): string | null {
  const dict = value instanceof PDFRef ? dictAt(context, value) : value
  return dict instanceof PDFDict ? textValue(dict.lookup(N('Name'))) : null
}

const sameName = (a: string | null, b: string) =>
  a !== null && a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The `/OC` of markups by layer: an optional content group of the export file named like the
 * layer (Export keeps the PDF's layers; it adds none). The default layer has none.
 */
export class LayerGroups {
  private readonly groups: { ref: PDFObject; name: string | null }[]

  constructor(
    readonly doc: PDFDocument,
    readonly document: PdfDocument,
  ) {
    const properties = doc.catalog.lookup(N('OCProperties'))
    const ocgs = properties instanceof PDFDict ? properties.lookup(N('OCGs')) : undefined
    this.groups = (ocgs instanceof PDFArray ? ocgs.asArray() : []).map((ref) => ({
      ref,
      name: ocName(doc.context, ref),
    }))
  }

  private layerName(markup: PdfMarkup): string | null {
    if (markup.layerId === DEFAULT_MARKUP_LAYER_ID) return null
    return this.document.layers.find((layer) => layer.id === markup.layerId)?.name ?? null
  }

  /** The `/OC` for the markup's layer, or null. `fallback`: the source annotation's `/OC`. */
  ocOf(markup: PdfMarkup, fallback?: PDFObject): PDFObject | null {
    const name = this.layerName(markup)
    if (name === null) return null
    if (fallback && sameName(ocName(this.doc.context, fallback), name)) return fallback
    return this.groups.find((group) => sameName(group.name, name))?.ref ?? null
  }

  /**
   * Writes the layer of a markup into its annotation. An untouched annotation keeps its `/OC` while
   * the markup is on the layer it was imported on.
   */
  write(dict: PDFDict, markup: PdfMarkup, untouched: boolean, planned?: PdfMarkup): void {
    const current = dict.get(N('OC'))
    if (untouched) {
      if (planned ? planned.layerId === markup.layerId : this.matches(dict, markup)) return
    }
    const oc = this.ocOf(markup, current)
    if (oc) dict.set(N('OC'), oc)
    else dict.delete(N('OC'))
  }

  private matches(dict: PDFDict, markup: PdfMarkup): boolean {
    const name = this.layerName(markup)
    const current = dict.get(N('OC'))
    return name === null ? !current : sameName(ocName(this.doc.context, current), name)
  }
}
