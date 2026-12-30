/**
 * Writing the files of a volume split: one new PDF per group of source pages, copied with pdf-lib
 * from the volume's file. Plain pdf-lib on bytes, no Node API, so it runs in the browser and in the
 * desktop app alike.
 *
 * Per file, through the export's page copier (`src/pdf/export/structure.ts`, the same code a
 * partial export uses):
 *
 * - **Pages** are copied as they are (size, boxes, rotation, resources, annotations); nothing of a
 *   page of another group is copied (references to one are written as `null`).
 * - **Links** (`/Link` annotations with `/Dest` or a GoTo `/A`) to a page of the same group point
 *   at its copy (named destinations written out as explicit ones); a link to a page outside the
 *   group is removed from the page. Links of other kinds (URI, GoToR, Launch) are kept.
 * - **Outline:** the volume's bookmarks in their order and hierarchy, without those whose page is
 *   outside the group; a parent whose page is outside but with kept bookmarks under it stays and
 *   points at its first kept descendant; web links and other non-page actions are kept.
 * - **Page labels:** the group's `labels` when given (the document model's labels, which the app
 *   reads back from `/PageLabels` when the file is imported); else the volume's own `/PageLabels`
 *   for those pages; else none (the file numbers its pages from 1).
 * - **Layers** (`/OCProperties`) and the form fields with a widget on the group's pages.
 *
 * **Memory (VS13):** the volume is parsed once (`loadSplitSource`) and the groups are written one
 * at a time (`splitPdfFiles`, an async generator: intake stores each file before the next is
 * written), each file's document dropped once saved; above `PDF_VOLUME_SPLIT.maxSourceBytes` the web refuses
 * (`canSplitOnWeb`), the desktop app has no limit.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFString,
} from 'pdf-lib'
import {
  carryAcroForm,
  carryLayers,
  copyPagesInto,
  createPageCopier,
  dropLeftOutDestinations,
  rebuildOutline,
  writePageLabels,
} from '../export/structure'
import { PDF_VOLUME_SPLIT } from '../../config/pdf-policy'

const N = (name: string) => PDFName.of(name)
const MIB = 1024 * 1024

/**
 * Whether a source file of `byteLength` bytes may be split in the web app (VS13,
 * `PDF_VOLUME_SPLIT.maxSourceBytes`); the desktop app has no limit and does not ask.
 */
export function canSplitOnWeb(byteLength: number): boolean {
  return byteLength <= PDF_VOLUME_SPLIT.maxSourceBytes
}

/** The web app's refusal above the limit. */
export const VOLUME_SPLIT_WEB_SIZE_REASON = `This PDF is larger than ${PDF_VOLUME_SPLIT.maxSourceBytes / MIB} MB. Split it in the desktop app.`
/** The refusal of a file pdf-lib cannot read. */
const VOLUME_SPLIT_UNREADABLE_REASON = 'This PDF could not be read to split it.'
/** The refusal of an encrypted file: pdf-lib cannot decrypt, its copies would be unreadable. */
export const VOLUME_SPLIT_ENCRYPTED_REASON =
  'This PDF is encrypted (it has a password or permissions), so it cannot be split.'

/** One file of the split: the source pages it holds, in that order. */
export interface VolumeSplitFileGroup {
  /** Source page indexes from 0, in the new file's order. */
  readonly sourceIndexes: readonly number[]
  /** The file's document title (`/Title`). */
  readonly title?: string
  /** The page labels of the new file's pages, one per source index (the document model's). */
  readonly labels?: readonly string[]
}

export interface SplitPdfFileOptions {
  /** Aborts between files with an `AbortError`. */
  readonly signal?: AbortSignal
  /** After each file is written: files done and the total. */
  readonly onProgress?: (done: number, total: number) => void
}

const abortError = () => new DOMException('The split was canceled.', 'AbortError')

/**
 * A volume loaded once for a split (pdf-lib): its document, page count and `/PageLabels`. Files are
 * written from it one at a time (`splitPdfFiles`); intake also reads its annotations and takes the
 * imported ones off its pages before writing (`src/pdf/intake`).
 */
export interface SplitSource {
  readonly pdf: PDFDocument
  readonly pageCount: number
  /** The volume's own page labels, or null when it has none. */
  readonly labels: readonly string[] | null
}

/**
 * Loads `bytes` for a split. Rejects with an `Error` carrying the reason to show when the file
 * cannot be read or is encrypted.
 */
export async function loadSplitSource(bytes: Uint8Array): Promise<SplitSource> {
  let pdf: PDFDocument
  try {
    pdf = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    })
  } catch {
    throw new Error(VOLUME_SPLIT_UNREADABLE_REASON)
  }
  if (pdf.isEncrypted) throw new Error(VOLUME_SPLIT_ENCRYPTED_REASON)
  await pdf.flush()
  return { pdf, pageCount: pdf.getPageCount(), labels: readPageLabels(pdf) }
}

/** Rejects groups without a page, with a page the file lacks, or labels that do not match. */
function checkGroups(source: SplitSource, groups: readonly VolumeSplitFileGroup[]): void {
  for (const group of groups) {
    if (!group.sourceIndexes.length) throw new Error('A file of the split has no page.')
    if (
      group.sourceIndexes.some(
        (index) => !Number.isInteger(index) || index < 0 || index >= source.pageCount,
      )
    )
      throw new Error('A page of the split is missing from the PDF.')
    if (group.labels && group.labels.length !== group.sourceIndexes.length)
      throw new Error('The page labels of a file of the split do not match its pages.')
  }
}

/**
 * The files of `groups` from `source`, handed out one at a time in group order (streaming: peak
 * memory is the loaded volume plus one file, not every file): each is written when the caller asks
 * for the next, so a caller that stores a file and drops it holds one at a time. Checks every group
 * first; aborts between files with an `AbortError`.
 */
export async function* splitPdfFiles(
  source: SplitSource,
  groups: readonly VolumeSplitFileGroup[],
  options: { readonly signal?: AbortSignal } = {},
): AsyncGenerator<Uint8Array, void, undefined> {
  checkGroups(source, groups)
  for (const group of groups) {
    if (options.signal?.aborted) throw abortError()
    yield await writeGroup(source.pdf, group, source.labels)
  }
}

/**
 * One PDF per group of `bytes` (the volume's file, not changed), in group order. Rejects with an
 * `Error` carrying the reason to show when the file cannot be read, is encrypted, or a group has
 * no page or a page the file lacks.
 */
export async function splitPdfFile(
  bytes: Uint8Array,
  groups: readonly VolumeSplitFileGroup[],
  options: SplitPdfFileOptions = {},
): Promise<Uint8Array[]> {
  const { signal, onProgress } = options
  if (signal?.aborted) throw abortError()
  const source = await loadSplitSource(bytes)
  const files: Uint8Array[] = []
  for await (const file of splitPdfFiles(source, groups, signal ? { signal } : {})) {
    files.push(file)
    onProgress?.(files.length, groups.length)
  }
  return files
}

/** The file of one group; the source's objects are as they were afterwards. */
async function writeGroup(
  original: PDFDocument,
  group: VolumeSplitFileGroup,
  sourceLabels: readonly string[] | null,
): Promise<Uint8Array> {
  const { sourceIndexes } = group
  const doc = await PDFDocument.create({ updateMetadata: false })
  const pages = createPageCopier(original, doc, sourceIndexes)
  const restore = dropLinksOutside(original, pages)
  try {
    const copies = copyPagesInto(original, doc, pages, sourceIndexes)
    carryLayers(original, doc, pages)
    carryAcroForm(original, doc, pages)
    rebuildOutline(original, doc, pages, copies)
  } finally {
    restore()
  }
  const labels =
    group.labels ?? (sourceLabels ? sourceIndexes.map((index) => sourceLabels[index]) : null)
  if (labels) writePageLabels(doc, labels)
  if (group.title) doc.setTitle(group.title, { showInWindowTitleBar: true })
  return doc.save()
}

/** Whether `annot` is a link into this file (a `/Dest` or a GoTo action). */
function linksInFile(annot: PDFDict): boolean {
  if (annot.has(N('Dest'))) return true
  const action = annot.lookup(N('A'))
  return action instanceof PDFDict && action.lookup(N('S')) === N('GoTo')
}

/**
 * Prepares the group's source pages for the copy: destinations to pages outside the group are
 * taken off (`dropLeftOutDestinations`) and the links that lose theirs leave the page's
 * `/Annots`. The source is shared by every group, so the change is undone by the returned
 * function once the pages are copied.
 */
function dropLinksOutside(
  original: PDFDocument,
  pages: ReturnType<typeof createPageCopier>,
): () => void {
  const sourcePages = original.getPages()
  const undo: (() => void)[] = []
  const links: { node: (typeof sourcePages)[number]['node']; annots: PDFArray }[] = []
  for (const index of new Set(pages.exported.values())) {
    const { node } = sourcePages[index]
    const annots = node.Annots()
    if (!annots) continue
    links.push({ node, annots })
    const raw = node.get(N('Annots'))
    undo.push(() => (raw ? node.set(N('Annots'), raw) : node.delete(N('Annots'))))
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookup(i)
      if (!(annot instanceof PDFDict) || !linksInFile(annot)) continue
      const dest = annot.get(N('Dest'))
      const action = annot.get(N('A'))
      undo.push(() => {
        for (const [name, value] of [
          ['Dest', dest],
          ['A', action],
        ] as const)
          if (value) annot.set(N(name), value)
          else annot.delete(N(name))
      })
    }
  }
  const before = new Map(
    links.map(({ annots }) => [
      annots,
      annots.asArray().map((entry) => {
        const annot = original.context.lookup(entry)
        return annot instanceof PDFDict && linksInFile(annot)
      }),
    ]),
  )
  dropLeftOutDestinations(original, pages)
  for (const { node, annots } of links) {
    const wasLink = before.get(annots) ?? []
    const kept = annots.asArray().filter((entry, i) => {
      const annot = original.context.lookup(entry)
      return !(wasLink[i] && annot instanceof PDFDict && !linksInFile(annot))
    })
    if (kept.length !== annots.size()) node.set(N('Annots'), original.context.obj(kept))
  }
  return () => {
    for (let i = undo.length - 1; i >= 0; i--) undo[i]()
  }
}

/**
 * The labels of every page from the file's `/PageLabels` number tree (decimal, Roman and letter
 * styles with prefix and start), or null when the file has none.
 */
export function readPageLabels(pdf: PDFDocument): string[] | null {
  const tree = pdf.catalog.lookup(N('PageLabels'))
  if (!(tree instanceof PDFDict)) return null
  const ranges: { start: number; dict: PDFDict }[] = []
  const seen = new Set<PDFDict>()
  const collect = (node: PDFDict) => {
    if (seen.has(node)) return
    seen.add(node)
    const nums = node.lookup(N('Nums'))
    if (nums instanceof PDFArray)
      for (let i = 0; i + 1 < nums.size(); i += 2) {
        const start = nums.lookup(i)
        const dict = nums.lookup(i + 1)
        if (start instanceof PDFNumber && dict instanceof PDFDict)
          ranges.push({ start: start.asNumber(), dict })
      }
    const kids = node.lookup(N('Kids'))
    if (kids instanceof PDFArray)
      for (let i = 0; i < kids.size(); i++) {
        const kid = kids.lookup(i)
        if (kid instanceof PDFDict) collect(kid)
      }
  }
  collect(tree)
  if (!ranges.length) return null
  ranges.sort((a, b) => a.start - b.start)
  const labels: string[] = []
  let at = -1
  for (let index = 0; index < pdf.getPageCount(); index++) {
    while (at + 1 < ranges.length && ranges[at + 1].start <= index) at++
    labels.push(at < 0 ? String(index + 1) : labelOf(ranges[at].dict, index - ranges[at].start))
  }
  return labels
}

/** The label of the page `offset` pages into the range `dict`. */
function labelOf(dict: PDFDict, offset: number): string {
  const prefix = textOf(dict.lookup(N('P')))
  const style = dict.lookup(N('S'))
  const first = dict.lookup(N('St'))
  const value = (first instanceof PDFNumber ? Math.max(1, first.asNumber()) : 1) + offset
  let number = ''
  if (style === N('D')) number = String(value)
  else if (style === N('R')) number = roman(value)
  else if (style === N('r')) number = roman(value).toLowerCase()
  else if (style === N('A')) number = letters(value)
  else if (style === N('a')) number = letters(value).toLowerCase()
  return prefix + number
}

function textOf(value: PDFObject | undefined): string {
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : ''
}

/** Upper-case Roman numerals (as pdf.js writes them). */
function roman(value: number): string {
  const table: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let rest = value
  let out = ''
  for (const [amount, digits] of table)
    while (rest >= amount) {
      out += digits
      rest -= amount
    }
  return out
}

/** A to Z, then AA to ZZ, AAA … (PDF 32000 12.4.2: the letter repeated). */
function letters(value: number): string {
  const letter = String.fromCharCode(65 + ((value - 1) % 26))
  return letter.repeat(Math.floor((value - 1) / 26) + 1)
}
