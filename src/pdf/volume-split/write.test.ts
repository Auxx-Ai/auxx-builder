/**
 * Writing the files of a volume split: pages, sizes and rotation, the outline filtered to each
 * file, links within a file remapped and links across files removed, page labels and the title.
 * Read back with pdf.js (outline, labels, links) and pdf-lib (pages). Synthetic fixtures.
 */
import { degrees, PDFDocument, PDFName, type PDFRef, PDFString } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { PDF_VOLUME_SPLIT } from '../../config/pdf-policy'
import { canSplitOnWeb, readPageLabels, splitPdfFile, VOLUME_SPLIT_ENCRYPTED_REASON } from './write'

const SIZES: [number, number][] = [
  [300, 400],
  [310, 410],
  [320, 420],
  [330, 430],
  [340, 440],
]

/**
 * A five-page volume: General (pages 1–2), Structural (3–5). Page 2 is rotated 90°.
 *
 * - Outline: General (p1) > Cover detail (p2); Structural (p3) > Framing (p4, by name `s4`),
 *   Details (p5, GoTo action); Site (a web link)
 * - Links: p1 → p2, p1 → p3, p1 → https; p4 → p5 by name `s5`
 * - Page labels: `G-1`, `G-2` (prefix and decimal), then `S-1` … `S-3`
 */
async function volume(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const { context } = pdf
  const pages = SIZES.map((size, index) => {
    const page = pdf.addPage(size)
    page.node.set(
      PDFName.of('Contents'),
      context.register(context.stream(`BT /F1 12 Tf 20 200 Td (MARK-${index}) Tj ET`)),
    )
    return page
  })
  pages[1].setRotation(degrees(90))
  const ref = (index: number) => pages[index].ref
  pdf.catalog.set(
    PDFName.of('Names'),
    context.obj({
      Dests: {
        Names: [PDFString.of('s4'), [ref(3), 'Fit'], PDFString.of('s5'), [ref(4), 'Fit']],
      },
    }),
  )
  const link = (page: number, entries: Record<string, unknown>) =>
    pages[page].node.addAnnot(
      context.register(
        context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [0, 0, 10, 10],
          P: ref(page),
          ...entries,
        } as never),
      ),
    )
  link(0, { Dest: [ref(1), 'Fit'] })
  link(0, { A: { S: 'GoTo', D: [ref(2), 'Fit'] } })
  link(0, { A: { S: 'URI', URI: PDFString.of('https://example.com/') } })
  link(3, { A: { S: 'GoTo', D: PDFString.of('s5') } })

  const [root, general, cover, structural, framing, details, site] = Array.from({ length: 7 }, () =>
    context.nextRef(),
  )
  const item = (at: PDFRef, parent: PDFRef, title: string, entries: Record<string, unknown>) =>
    context.assign(
      at,
      context.obj({ Title: PDFString.of(title), Parent: parent, ...entries } as never),
    )
  item(general, root, 'General', {
    Next: structural,
    First: cover,
    Last: cover,
    Count: 1,
    Dest: [ref(0), 'Fit'],
  })
  item(cover, general, 'Cover detail', { Dest: [ref(1), 'Fit'] })
  item(structural, root, 'Structural', {
    Prev: general,
    Next: site,
    First: framing,
    Last: details,
    Count: 2,
    Dest: [ref(2), 'Fit'],
  })
  item(framing, structural, 'Framing', { Next: details, Dest: PDFString.of('s4') })
  item(details, structural, 'Details', {
    Prev: framing,
    A: { S: 'GoTo', D: [ref(4), 'FitH', 100] },
  })
  item(site, root, 'Site', {
    Prev: structural,
    A: { S: 'URI', URI: PDFString.of('https://example.com/') },
  })
  context.assign(root, context.obj({ Type: 'Outlines', First: general, Last: site, Count: 5 }))
  pdf.catalog.set(PDFName.of('Outlines'), root)
  pdf.catalog.set(
    PDFName.of('PageLabels'),
    context.obj({
      Nums: [0, { S: 'D', P: PDFString.of('G-') }, 2, { S: 'D', P: PDFString.of('S-') }],
    }),
  )
  return pdf.save()
}

interface ReadBookmark {
  title: string
  to: number | string | null
  items: ReadBookmark[]
}

/** Outline, labels, links (target page index, or the URL) and title as pdf.js reads them. */
async function readBack(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 })
  const pdf = await task.promise
  try {
    const pageOf = async (dest: unknown): Promise<number | null> => {
      const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
      if (!Array.isArray(explicit) || !explicit[0]) return null
      return pdf.getPageIndex(explicit[0])
    }
    const walk = async (items: any[]): Promise<ReadBookmark[]> => {
      const out: ReadBookmark[] = []
      for (const item of items)
        out.push({
          title: item.title,
          to: item.url ?? (await pageOf(item.dest)),
          items: await walk(item.items),
        })
      return out
    }
    const links: (number | string | null)[][] = []
    for (let number = 1; number <= pdf.numPages; number++) {
      const list: (number | string | null)[] = []
      for (const annotation of await (await pdf.getPage(number)).getAnnotations())
        if (annotation.subtype === 'Link')
          list.push(annotation.url ?? (await pageOf(annotation.dest)))
      links.push(list)
    }
    const { info } = await pdf.getMetadata()
    return {
      outline: await walk((await pdf.getOutline()) ?? []),
      labels: await pdf.getPageLabels(),
      links,
      title: (info as { Title?: string }).Title,
    }
  } finally {
    await task.destroy()
  }
}

async function pagesOf(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((page) => ({
    size: [page.getWidth(), page.getHeight()],
    rotation: page.getRotation().angle,
  }))
}

describe('splitPdfFile', () => {
  it('writes one file per group with its pages, outline, links and labels', async () => {
    const source = await volume()
    const before = source.slice()
    const [general, structural] = await splitPdfFile(source, [
      { sourceIndexes: [0, 1], title: 'Vol 1 – General' },
      { sourceIndexes: [2, 3, 4], title: 'Vol 1 – Structural' },
    ])
    expect(source).toEqual(before)

    expect(await pagesOf(general)).toEqual([
      { size: SIZES[0], rotation: 0 },
      { size: SIZES[1], rotation: 90 },
    ])
    expect((await pagesOf(structural)).map((page) => page.size)).toEqual(SIZES.slice(2))

    const g = await readBack(general)
    expect(g.title).toBe('Vol 1 – General')
    expect(g.labels).toEqual(['G-1', 'G-2'])
    // p1 → p2 remapped, p1 → p3 removed, the web link kept.
    expect(g.links).toEqual([[1, 'https://example.com/'], []])
    expect(g.outline).toEqual([
      { title: 'General', to: 0, items: [{ title: 'Cover detail', to: 1, items: [] }] },
      { title: 'Site', to: 'https://example.com/', items: [] },
    ])

    const s = await readBack(structural)
    expect(s.title).toBe('Vol 1 – Structural')
    expect(s.labels).toEqual(['S-1', 'S-2', 'S-3'])
    // p4 → p5 by name, written out as the copy's page.
    expect(s.links).toEqual([[], [2], []])
    expect(s.outline).toEqual([
      {
        title: 'Structural',
        to: 0,
        items: [
          { title: 'Framing', to: 1, items: [] },
          { title: 'Details', to: 2, items: [] },
        ],
      },
      { title: 'Site', to: 'https://example.com/', items: [] },
    ])
  })

  it('leaves the source as it was for the next group', async () => {
    // Page 1's link to page 3 is dropped from the first file and kept in the second.
    const [first, second] = await splitPdfFile(await volume(), [
      { sourceIndexes: [0, 1] },
      { sourceIndexes: [0, 2] },
    ])
    expect((await readBack(first)).links[0]).toEqual([1, 'https://example.com/'])
    expect((await readBack(second)).links[0]).toEqual([1, 'https://example.com/'])
  })

  it('lifts kept bookmarks under a parent whose page is in another file', async () => {
    const [file] = await splitPdfFile(await volume(), [{ sourceIndexes: [3, 4] }])
    expect((await readBack(file)).outline).toEqual([
      {
        title: 'Structural',
        to: 0,
        items: [
          { title: 'Framing', to: 0, items: [] },
          { title: 'Details', to: 1, items: [] },
        ],
      },
      { title: 'Site', to: 'https://example.com/', items: [] },
    ])
  })

  it('writes the labels it is given', async () => {
    const [file] = await splitPdfFile(await volume(), [
      { sourceIndexes: [2, 3], labels: ['S-101', 'S-102'] },
    ])
    expect((await readBack(file)).labels).toEqual(['S-101', 'S-102'])
  })

  it('refuses a group with a page the file lacks, and an aborted split', async () => {
    const source = await volume()
    await expect(splitPdfFile(source, [{ sourceIndexes: [5] }])).rejects.toThrow(/missing/)
    await expect(splitPdfFile(source, [{ sourceIndexes: [] }])).rejects.toThrow(/no page/)
    const controller = new AbortController()
    controller.abort()
    await expect(
      splitPdfFile(source, [{ sourceIndexes: [0] }], { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('refuses an encrypted file', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage()
    pdf.context.trailerInfo.Encrypt = pdf.context.obj({ Filter: 'Standard' })
    await expect(splitPdfFile(await pdf.save(), [{ sourceIndexes: [0] }])).rejects.toThrow(
      VOLUME_SPLIT_ENCRYPTED_REASON,
    )
  })
})

describe('readPageLabels', () => {
  it('reads Roman, letter and decimal ranges with a start', async () => {
    const pdf = await PDFDocument.create()
    for (let i = 0; i < 6; i++) pdf.addPage()
    pdf.catalog.set(
      PDFName.of('PageLabels'),
      pdf.context.obj({
        Nums: [0, { S: 'r' }, 2, { S: 'A', St: 26 }, 4, { S: 'D', St: 10, P: PDFString.of('X-') }],
      }),
    )
    expect(readPageLabels(pdf)).toEqual(['i', 'ii', 'Z', 'AA', 'X-10', 'X-11'])
  })

  it('is null without page labels', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage()
    expect(readPageLabels(pdf)).toBeNull()
  })
})

describe('canSplitOnWeb', () => {
  it('allows files up to the limit', () => {
    expect(canSplitOnWeb(PDF_VOLUME_SPLIT.maxSourceBytes)).toBe(true)
    expect(canSplitOnWeb(PDF_VOLUME_SPLIT.maxSourceBytes + 1)).toBe(false)
  })
})
