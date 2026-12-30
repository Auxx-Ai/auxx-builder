/**
 * The document's own outline on export: `records.outline` written to `/Outlines` after the file's
 * bookmarks, which stay as they are (kept in place for the whole file, rebuilt by `rebuildOutline`
 * otherwise). Each top-level entry of the document's outline (Auto-setup's Sheets branch) becomes a
 * top-level bookmark of its own. An entry opens its page fitted (`/Fit`), or its region (`/FitR`);
 * one whose page is not exported opens where its first exported descendant does, and is left out
 * without one.
 */
import { type PDFDocument, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef } from 'pdf-lib'
import type { PdfPage } from '../model/document'
import type { PdfOutlineEntry } from '../model/outline'
import { pageSpace, pdfLibPageFrame } from './page-space'

const N = (name: string) => PDFName.of(name)
const round = (value: number) => Math.round(value * 1e4) / 1e4

interface Node {
  entry: PdfOutlineEntry
  children: Node[]
}

/** The flat outline as a tree (depths as saved; validation keeps each step at most one down). */
function treeOf(outline: readonly PdfOutlineEntry[]): Node[] {
  const top: Node[] = []
  const stack: Node[] = []
  for (const entry of outline) {
    const node: Node = { entry, children: [] }
    while (stack.length > entry.depth) stack.pop()
    ;(stack.length ? stack[stack.length - 1].children : top).push(node)
    stack.push(node)
  }
  return top
}

/**
 * Appends `outline` to `doc`'s `/Outlines` (made when the file has none). `pages[i]` is the
 * exported page at `doc.getPage(i)`. Nothing is written without an exported entry.
 */
export function appendDocumentOutline(
  doc: PDFDocument,
  outline: readonly PdfOutlineEntry[] | undefined,
  pages: readonly PdfPage[],
): void {
  if (!outline?.length) return
  const indexOf = new Map(pages.map((page, index) => [page.id, index]))
  const destOf = (entry: PdfOutlineEntry): unknown[] | null => {
    const index = entry.pageId === null ? undefined : indexOf.get(entry.pageId)
    if (index === undefined) return null
    const page = doc.getPage(index)
    if (!entry.regionMm) return [page.ref, 'Fit']
    const space = pageSpace(pdfLibPageFrame(page))
    const a = space.toUser({ x: entry.regionMm.minX, y: entry.regionMm.minY })
    const b = space.toUser({ x: entry.regionMm.maxX, y: entry.regionMm.maxY })
    return [
      page.ref,
      'FitR',
      round(Math.min(a.x, b.x)),
      round(Math.min(a.y, b.y)),
      round(Math.max(a.x, b.x)),
      round(Math.max(a.y, b.y)),
    ]
  }

  interface Written {
    title: string
    dest: unknown[] | null
    children: Written[]
  }
  const resolve = (nodes: Node[]): Written[] =>
    nodes.flatMap((node) => {
      const children = resolve(node.children)
      let dest = destOf(node.entry)
      if (!dest && node.entry.pageId !== null) {
        if (!children.length) return []
        dest = firstDest(children)
      } else if (!dest && !children.length) return []
      return [{ title: node.entry.title, dest, children }]
    })
  const firstDest = (list: Written[]): unknown[] | null => {
    for (const item of list) {
      const dest = item.dest ?? firstDest(item.children)
      if (dest) return dest
    }
    return null
  }
  const top = resolve(treeOf(outline))
  if (!top.length) return

  const { context } = doc
  let root = doc.catalog.lookup(N('Outlines'))
  let rootRef = doc.catalog.get(N('Outlines'))
  if (root instanceof PDFDict && !(rootRef instanceof PDFRef)) {
    rootRef = context.register(root)
    doc.catalog.set(N('Outlines'), rootRef)
  }
  if (!(root instanceof PDFDict) || !(rootRef instanceof PDFRef)) {
    rootRef = context.nextRef()
    root = context.obj({ Type: 'Outlines' })
    context.assign(rootRef as PDFRef, root as PDFDict)
    doc.catalog.set(N('Outlines'), rootRef)
  }
  const rootDict = root as PDFDict
  const parentRef = rootRef as PDFRef

  /** Writes `list` under `parent` (closed below the top level); first, last, shown count. */
  const write = (
    list: Written[],
    parent: PDFRef,
  ): { first: PDFRef; last: PDFRef; refs: PDFRef[] } => {
    const refs = list.map(() => context.nextRef())
    list.forEach((item, index) => {
      const dict = context.obj({ Title: PDFHexString.fromText(item.title), Parent: parent })
      if (index > 0) dict.set(N('Prev'), refs[index - 1])
      if (index < list.length - 1) dict.set(N('Next'), refs[index + 1])
      if (item.dest) dict.set(N('Dest'), context.obj(item.dest as never))
      if (item.children.length) {
        const under = write(item.children, refs[index])
        dict.set(N('First'), under.first)
        dict.set(N('Last'), under.last)
        // Closed: a negative count of the children shown when it is opened.
        dict.set(N('Count'), PDFNumber.of(-item.children.length))
      }
      context.assign(refs[index], dict)
    })
    return { first: refs[0], last: refs[refs.length - 1], refs }
  }

  const { first, last, refs } = write(top, parentRef)
  const previousLast = rootDict.get(N('Last'))
  if (previousLast instanceof PDFRef) {
    const lastDict = context.lookup(previousLast)
    if (lastDict instanceof PDFDict) lastDict.set(N('Next'), first)
    const firstDict = context.lookup(first)
    if (firstDict instanceof PDFDict) firstDict.set(N('Prev'), previousLast)
  } else rootDict.set(N('First'), first)
  rootDict.set(N('Last'), last)
  const count = rootDict.lookup(N('Count'))
  const shown = count instanceof PDFNumber ? Math.abs(count.asNumber()) : 0
  rootDict.set(N('Count'), PDFNumber.of(shown + refs.length))
}
