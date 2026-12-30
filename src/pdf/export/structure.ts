/**
 * What an export file keeps of its source beyond the pages (PDF page drag plan): a document whose
 * pages are not the source's own in the source's order (a subset, a reorder, pages deleted or
 * appended) is written as a new file of copied pages, and this module carries the rest:
 *
 * - **One copier** (`createPageCopier`) for the pages, the imported annotations and the catalog
 *   entries, so an object reached twice is one object in the new file (the layer groups the pages'
 *   content refers to are the ones the layer list holds). Every page that is not exported, the page
 *   tree and the catalog are closed to it: a reference to one of them is written as `null`, so
 *   nothing of a page left out reaches the file.
 * - **Links** (`dropLeftOutDestinations`): a destination on an exported page that points at a page
 *   left out is removed before the copy; a named one is written out, since the new file has no
 *   name tree.
 * - **PDF layers** (`carryLayers`): the source's `/OCProperties`.
 * - **The form** (`carryAcroForm`, PDF forms plan, F10): the source's `/AcroForm` with the fields
 *   that have a widget on an exported page.
 * - **The outline** (`rebuildOutline`): built anew from the source's, in its order, without the
 *   bookmarks of pages left out.
 * - **Page labels** (`writePageLabels`): from the document's labels, for the source file too.
 */
import {
  PDFArray,
  type PDFContext,
  PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  type PDFObject,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFString,
} from 'pdf-lib'

const N = (name: string) => PDFName.of(name)
const key = (ref: PDFRef): string => `${ref.objectNumber} ${ref.generationNumber} R`

/** The copier of one export, with the source pages it may copy. */
export interface PageCopier {
  copier: PDFObjectCopier
  /** The exported source pages by reference: their source index. */
  exported: ReadonlyMap<string, number>
  /** Every source page by reference: its source index. */
  sourcePages: ReadonlyMap<string, number>
}

/**
 * A copier from `original` into `doc` that copies the pages at `sourceIndexes` only: the other
 * pages, the page tree's nodes and the catalog are mapped to `null` before anything is copied.
 */
export function createPageCopier(
  original: PDFDocument,
  doc: PDFDocument,
  sourceIndexes: readonly number[],
): PageCopier {
  const copier = PDFObjectCopier.for(original.context, doc.context)
  // pdf-lib keeps the map private; a reference found in it is not followed.
  const traversed = (copier as unknown as { traversedObjects: Map<PDFObject, PDFObject> })
    .traversedObjects
  const wanted = new Set(sourceIndexes)
  const exported = new Map<string, number>()
  const sourcePages = new Map<string, number>()
  original.getPages().forEach((page, index) => {
    sourcePages.set(key(page.ref), index)
    if (wanted.has(index)) exported.set(key(page.ref), index)
    else traversed.set(page.ref, PDFNull)
  })
  const root = original.context.trailerInfo.Root
  if (root instanceof PDFRef) traversed.set(root, PDFNull)
  const seen = new Set<string>()
  const closeTree = (node: PDFObject | undefined) => {
    if (!(node instanceof PDFRef) || seen.has(key(node)) || sourcePages.has(key(node))) return
    seen.add(key(node))
    traversed.set(node, PDFNull)
    const dict = original.context.lookup(node)
    const kids = dict instanceof PDFDict ? dict.lookup(N('Kids')) : undefined
    if (kids instanceof PDFArray) for (const kid of kids.asArray()) closeTree(kid)
  }
  closeTree(original.catalog.get(N('Pages')))
  closeLeftOutFields(original, traversed, exported)
  return { copier, exported, sourcePages }
}

/**
 * Closes the form fields of the source's `/AcroForm` that have no widget on an exported page (a
 * widget is an `/Annots` entry of the page): a field is kept when it is such a widget or a field
 * under it is kept. A kept widget's `/Parent` then copies its fields with the left-out ones as
 * `null` in their `/Kids` (`carryAcroForm` takes those out), and nothing of a left-out field
 * reaches the file.
 */
function closeLeftOutFields(
  original: PDFDocument,
  traversed: Map<PDFObject, PDFObject>,
  exported: ReadonlyMap<string, number>,
): void {
  const form = original.catalog.lookup(N('AcroForm'))
  const fields = form instanceof PDFDict ? form.lookup(N('Fields')) : undefined
  if (!(fields instanceof PDFArray)) return
  const { context } = original
  const onPage = new Set<PDFDict>()
  for (const page of original.getPages()) {
    if (!exported.has(key(page.ref))) continue
    const annots = page.node.Annots()
    for (const entry of annots?.asArray() ?? []) {
      const dict = context.lookup(entry)
      if (dict instanceof PDFDict) onPage.add(dict)
    }
  }
  const kept = new Map<PDFDict, boolean>()
  const keep = (node: PDFObject): boolean => {
    const dict = context.lookup(node)
    if (!(dict instanceof PDFDict)) return false
    const known = kept.get(dict)
    if (known !== undefined) return known
    kept.set(dict, false)
    let keeps = onPage.has(dict)
    const kids = dict.lookup(N('Kids'))
    // Every kid is visited, so each left-out one is closed.
    if (kids instanceof PDFArray) for (const kid of kids.asArray()) keeps = keep(kid) || keeps
    kept.set(dict, keeps)
    if (!keeps) traversed.set(node, PDFNull)
    return keeps
  }
  for (const field of fields.asArray()) keep(field)
}

/**
 * The source's form (`/AcroForm`) in the new file's catalog, for the fields with a widget on an
 * exported page (PDF forms plan, F10). Run after `copyPagesInto`: the fields are the copies the
 * pages' widgets reach, so a widget and its field are one object. `/Fields`, `/Kids` and `/CO`
 * (calculation order) hold the kept fields only; `/DR`, `/DA`, `/Q` and `/NeedAppearances` are
 * carried, `/SigFlags` only while a signature field is kept, and `/XFA` never (the fields it
 * describes may be gone). Nothing is written when no field is kept. A text box's export adds its
 * `/DA` fonts to this `/DR` later (`annotations.ts`, `getOrCreateAcroForm`).
 */
export function carryAcroForm(original: PDFDocument, doc: PDFDocument, pages: PageCopier): void {
  const form = original.catalog.lookup(N('AcroForm'))
  const sourceFields = form instanceof PDFDict ? form.lookup(N('Fields')) : undefined
  if (!(form instanceof PDFDict) || !(sourceFields instanceof PDFArray)) return
  const { context } = doc
  const isKept = (entry: PDFObject) => {
    const value = context.lookup(entry)
    return value !== undefined && value !== PDFNull
  }
  const keptOf = (array: PDFArray): PDFObject[] => array.asArray().filter(isKept)
  const fields = keptOf(pages.copier.copy(sourceFields))
  if (!fields.length) return

  let signature = false
  const seen = new Set<PDFDict>()
  const prune = (node: PDFObject, type: PDFObject | undefined) => {
    const dict = context.lookup(node)
    if (!(dict instanceof PDFDict) || seen.has(dict)) return
    seen.add(dict)
    const fieldType = dict.lookup(N('FT')) ?? type
    const kids = dict.lookup(N('Kids'))
    if (kids instanceof PDFArray) {
      const own = keptOf(kids)
      // A button field's `/Opt` holds the export value of each kid, in the order of `/Kids`.
      const options = dict.lookup(N('Opt'))
      if (fieldType === N('Btn') && options instanceof PDFArray && options.size() === kids.size())
        dict.set(
          N('Opt'),
          context.obj(options.asArray().filter((_, index) => isKept(kids.get(index)))),
        )
      dict.set(N('Kids'), context.obj(own))
      for (const kid of own) prune(kid, fieldType)
      // A radio group (or same-name checkboxes) whose chosen button is on a page left out: no kept
      // button carries `/V`, so the group is written as off rather than with a value none shows.
      const value = dict.get(N('V'))
      if (
        fieldType === N('Btn') &&
        value instanceof PDFName &&
        value !== N('Off') &&
        !own.some((kid) => hasOnState(context, kid, value))
      )
        dict.set(N('V'), N('Off'))
    } else if (fieldType === N('Sig')) signature = true
  }
  for (const field of fields) prune(field, undefined)

  const carried = context.obj({ Fields: fields })
  for (const name of ['DR', 'DA', 'Q', 'NeedAppearances']) {
    const value = form.get(N(name))
    if (value !== undefined) carried.set(N(name), pages.copier.copy(value))
  }
  const flags = form.get(N('SigFlags'))
  if (signature && flags !== undefined) carried.set(N('SigFlags'), pages.copier.copy(flags))
  const order = form.lookup(N('CO'))
  if (order instanceof PDFArray) {
    const kept = keptOf(pages.copier.copy(order))
    if (kept.length) carried.set(N('CO'), context.obj(kept))
  }
  doc.catalog.set(N('AcroForm'), context.register(carried))
}

/** Whether the button widget `node` (or a widget under it) has the appearance state `state`. */
function hasOnState(context: PDFContext, node: PDFObject, state: PDFName): boolean {
  const dict = context.lookup(node)
  if (!(dict instanceof PDFDict)) return false
  const normal = dict.lookup(N('AP'))
  const states = normal instanceof PDFDict ? normal.lookup(N('N')) : undefined
  if (states instanceof PDFDict && states.has(state)) return true
  const kids = dict.lookup(N('Kids'))
  return kids instanceof PDFArray && kids.asArray().some((kid) => hasOnState(context, kid, state))
}

/**
 * The pages at `sourceIndexes` copied into `doc` and added in that order. A page is copied by its
 * reference, so `/P` of its annotations and destinations on other pages point at the one copy.
 */
export function copyPagesInto(
  original: PDFDocument,
  doc: PDFDocument,
  { copier }: PageCopier,
  sourceIndexes: readonly number[],
): Map<number, PDFRef> {
  const sourcePages = original.getPages()
  const copies = new Map<number, PDFRef>()
  for (const index of sourceIndexes) {
    const page = sourcePages[index]
    let ref: PDFRef
    if (copies.has(index)) ref = doc.context.register(copier.copy(page.node))
    else {
      ref = copier.copy(page.ref)
      copies.set(index, ref)
    }
    const leaf = doc.context.lookup(ref)
    if (!(leaf instanceof PDFPageLeaf)) throw new Error('A page of this PDF could not be copied.')
    doc.addPage(PDFPage.of(leaf, ref, doc))
  }
  return copies
}

/** An explicit destination (`[page /Fit …]`) with the source page it points at. */
interface Destination {
  array: PDFArray
  /** The source page's index, or null when the first entry is not a page of the file. */
  sourceIndex: number | null
}

/** Resolves destinations of the source: explicit arrays, names (`/Dests`) and strings (`/Names`). */
class Destinations {
  private readonly context: PDFContext
  private readonly names: PDFDict | null
  private readonly tree: PDFDict | null

  constructor(
    original: PDFDocument,
    private readonly sourcePages: ReadonlyMap<string, number>,
  ) {
    this.context = original.context
    const dests = original.catalog.lookup(N('Dests'))
    this.names = dests instanceof PDFDict ? dests : null
    const names = original.catalog.lookup(N('Names'))
    const tree = names instanceof PDFDict ? names.lookup(N('Dests')) : undefined
    this.tree = tree instanceof PDFDict ? tree : null
  }

  /** The explicit destination of a `/Dest` or `/D` value, or null. */
  resolve(value: PDFObject | undefined): Destination | null {
    let target = value instanceof PDFRef ? this.context.lookup(value) : value
    if (target instanceof PDFName) target = this.names?.lookup(target)
    else if (target instanceof PDFString || target instanceof PDFHexString)
      target = this.inTree(this.tree, target.decodeText(), new Set())
    if (target instanceof PDFDict) target = target.lookup(N('D'))
    if (!(target instanceof PDFArray) || target.size() < 1) return null
    const page = target.get(0)
    return {
      array: target,
      sourceIndex: page instanceof PDFRef ? (this.sourcePages.get(key(page)) ?? null) : null,
    }
  }

  private inTree(node: PDFDict | null, name: string, seen: Set<PDFDict>): PDFObject | undefined {
    if (!node || seen.has(node)) return undefined
    seen.add(node)
    const names = node.lookup(N('Names'))
    if (names instanceof PDFArray)
      for (let i = 0; i + 1 < names.size(); i += 2) {
        const entry = names.lookup(i)
        if (
          (entry instanceof PDFString || entry instanceof PDFHexString) &&
          entry.decodeText() === name
        )
          return names.lookup(i + 1)
      }
    const kids = node.lookup(N('Kids'))
    if (kids instanceof PDFArray)
      for (let i = 0; i < kids.size(); i++) {
        const kid = kids.lookup(i)
        const found = kid instanceof PDFDict ? this.inTree(kid, name, seen) : undefined
        if (found) return found
      }
    return undefined
  }
}

/** Whether `action` is a GoTo action (a destination in this file). */
const isGoTo = (action: PDFObject | undefined): action is PDFDict =>
  action instanceof PDFDict && action.lookup(N('S')) === N('GoTo')

/**
 * Takes destinations at pages left out off the annotations of the exported source pages (`/Dest`,
 * and `/A` when it is a GoTo action), and writes named ones out as explicit destinations. The
 * source file's objects are changed; it is this export's own copy.
 */
export function dropLeftOutDestinations(original: PDFDocument, pages: PageCopier): void {
  const destinations = new Destinations(original, pages.sourcePages)
  const sourcePages = original.getPages()
  const exported = new Set(pages.exported.values())
  const kept = (value: PDFObject | undefined): PDFArray | null => {
    const destination = destinations.resolve(value)
    return destination && destination.sourceIndex !== null && exported.has(destination.sourceIndex)
      ? destination.array
      : null
  }
  for (const index of exported) {
    const annots = sourcePages[index].node.Annots()
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookup(i)
      if (!(annot instanceof PDFDict)) continue
      if (annot.has(N('Dest'))) {
        const array = kept(annot.get(N('Dest')))
        if (array) annot.set(N('Dest'), array)
        else annot.delete(N('Dest'))
      }
      const action = annot.lookup(N('A'))
      if (isGoTo(action)) {
        const array = kept(action.get(N('D')))
        if (array) {
          // The action may be shared with an annotation of another page.
          const own = action.clone()
          own.set(N('D'), array)
          own.delete(N('Next'))
          annot.set(N('A'), own)
        } else annot.delete(N('A'))
      }
    }
  }
}

/** The source's layer list (`/OCProperties`) in the new file's catalog. */
export function carryLayers(original: PDFDocument, doc: PDFDocument, pages: PageCopier): void {
  const properties = original.catalog.get(N('OCProperties'))
  if (properties) doc.catalog.set(N('OCProperties'), pages.copier.copy(properties))
}

/** One bookmark of the rebuilt outline. */
interface Bookmark {
  title: PDFObject
  color: PDFObject | undefined
  style: PDFObject | undefined
  /** Shown with its children (a positive `/Count` in the source). */
  open: boolean
  /** The destination in the new file, or null (a heading, or another kind of action). */
  dest: PDFArray | null
  /** An action that is not a GoTo, copied. */
  action: PDFObject | null
  children: Bookmark[]
}

/**
 * The source's outline written into `doc` for the exported pages (`copies`: new page reference by
 * source index), in the source's order. A bookmark is kept when its page is exported, when it has
 * no page (a heading without children, another kind of action), or when a bookmark under it is
 * kept; one whose own page is left out then points where its first kept descendant does.
 */
export function rebuildOutline(
  original: PDFDocument,
  doc: PDFDocument,
  pages: PageCopier,
  copies: ReadonlyMap<number, PDFRef>,
): void {
  const { context } = original
  const outlines = original.catalog.lookup(N('Outlines'))
  if (!(outlines instanceof PDFDict)) return
  const destinations = new Destinations(original, pages.sourcePages)
  const seen = new Set<PDFDict>()

  const destOf = (value: PDFObject | undefined): PDFArray | 'left-out' | null => {
    const destination = destinations.resolve(value)
    if (!destination) return null
    const page = destination.sourceIndex === null ? undefined : copies.get(destination.sourceIndex)
    if (!page) return 'left-out'
    const rest = destination.array.asArray().slice(1)
    return doc.context.obj([page, ...rest.map((item) => pages.copier.copy(item))])
  }

  const read = (first: PDFObject | undefined): Bookmark[] => {
    const list: Bookmark[] = []
    let next = first
    while (next) {
      const item = next instanceof PDFRef ? context.lookup(next) : next
      if (!(item instanceof PDFDict) || seen.has(item)) break
      seen.add(item)
      next = item.get(N('Next'))
      const children = read(item.get(N('First')))
      const action = item.lookup(N('A'))
      let dest: PDFArray | 'left-out' | null = null
      let other: PDFObject | null = null
      if (item.has(N('Dest'))) dest = destOf(item.get(N('Dest'))) ?? 'left-out'
      else if (isGoTo(action)) dest = destOf(action.get(N('D'))) ?? 'left-out'
      else if (action) other = pages.copier.copy(item.get(N('A')) as PDFObject)
      const hadChildren = item.has(N('First'))
      if (dest === 'left-out') {
        if (!children.length) continue
        dest = firstDest(children)
      } else if (dest === null && other === null && hadChildren && !children.length) continue
      const count = item.lookup(N('Count'))
      list.push({
        title: pages.copier.copy(item.lookup(N('Title')) ?? PDFString.of('')),
        color: item.lookup(N('C')),
        style: item.lookup(N('F')),
        open: count instanceof PDFNumber && count.asNumber() > 0,
        dest,
        action: other,
        children,
      })
    }
    return list
  }

  const top = read(outlines.get(N('First')))
  if (!top.length) return

  /** Writes `list` under `parent`; returns the first and last references and the shown count. */
  const write = (
    list: Bookmark[],
    parent: PDFRef,
  ): { first: PDFRef; last: PDFRef; shown: number } => {
    const refs = list.map(() => doc.context.nextRef())
    let shown = 0
    list.forEach((bookmark, index) => {
      const dict = doc.context.obj({ Title: bookmark.title, Parent: parent })
      if (index > 0) dict.set(N('Prev'), refs[index - 1])
      if (index < list.length - 1) dict.set(N('Next'), refs[index + 1])
      if (bookmark.dest) dict.set(N('Dest'), bookmark.dest)
      else if (bookmark.action) dict.set(N('A'), bookmark.action)
      if (bookmark.color) dict.set(N('C'), pages.copier.copy(bookmark.color))
      if (bookmark.style) dict.set(N('F'), pages.copier.copy(bookmark.style))
      shown += 1
      if (bookmark.children.length) {
        const under = write(bookmark.children, refs[index])
        dict.set(N('First'), under.first)
        dict.set(N('Last'), under.last)
        dict.set(N('Count'), PDFNumber.of(bookmark.open ? under.shown : -under.shown))
        if (bookmark.open) shown += under.shown
      }
      doc.context.assign(refs[index], dict)
    })
    return { first: refs[0], last: refs[refs.length - 1], shown }
  }

  const rootRef = doc.context.nextRef()
  const { first, last, shown } = write(top, rootRef)
  doc.context.assign(
    rootRef,
    doc.context.obj({ Type: 'Outlines', First: first, Last: last, Count: shown }),
  )
  doc.catalog.set(N('Outlines'), rootRef)
  const mode = original.catalog.lookup(N('PageMode'))
  if (mode instanceof PDFName) doc.catalog.set(N('PageMode'), mode)
}

/** The first destination among `list` and what is under it, in outline order. */
function firstDest(list: readonly Bookmark[]): PDFArray | null {
  for (const bookmark of list) {
    const dest = bookmark.dest ?? firstDest(bookmark.children)
    if (dest) return dest
  }
  return null
}

/** A page label range: a run of decimal numbers from `start`, or one page named `prefix`. */
export type PageLabelRange = { index: number; start: number } | { index: number; prefix: string }

/** A label that a decimal range writes as it is (no sign, no leading zero, from 1). */
const decimal = (label: string): number | null =>
  /^[1-9]\d*$/.test(label) && Number.isSafeInteger(Number(label)) ? Number(label) : null

/** The ranges that give `labels` in page order. */
export function pageLabelRanges(labels: readonly string[]): PageLabelRange[] {
  const ranges: PageLabelRange[] = []
  let previous: number | null = null
  labels.forEach((label, index) => {
    const number = decimal(label)
    if (number === null) ranges.push({ index, prefix: label })
    else if (previous === null || number !== previous + 1) ranges.push({ index, start: number })
    previous = number
  })
  return ranges
}

/**
 * `/PageLabels` of the file from the labels of its pages in order. Labels that are the page
 * numbers from 1 need no entry, and a source's entry is taken out.
 */
export function writePageLabels(doc: PDFDocument, labels: readonly string[]): void {
  const ranges = pageLabelRanges(labels)
  if (ranges.length === 1 && 'start' in ranges[0] && ranges[0].start === 1) {
    doc.catalog.delete(N('PageLabels'))
    return
  }
  const nums: PDFObject[] = []
  for (const range of ranges) {
    nums.push(
      PDFNumber.of(range.index),
      'start' in range
        ? doc.context.obj({ S: 'D', St: range.start })
        : doc.context.obj({ P: PDFHexString.fromText(range.prefix) }),
    )
  }
  doc.catalog.set(N('PageLabels'), doc.context.obj({ Nums: nums }))
}
