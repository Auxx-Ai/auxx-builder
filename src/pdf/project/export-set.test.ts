/**
 * Export set (P5-o): the members' exported names, two members exported with a link between them
 * read back with pdf-lib as `/GoToR` to the other's exported name beside it, the web's `.zip` and
 * the desktop's folder.
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFString } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { INTER_WOFF_FILES, type PdfFontSource } from '../../integrations/pdf/fonts'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { LINKS_LAYER_ID, type PdfLinkAction } from '../model/link'
import { defaultMarkupStyle, GUEST_MARKUP_AUTHOR, type PdfMarkup } from '../model/markup'
import {
  exportSetFileNames,
  exportSetFiles,
  exportSetZipName,
  saveExportedSet,
  zipExportedSet,
} from './export-set'

const require = createRequire(import.meta.url)
const FONT_DIR = join(dirname(require.resolve('@fontsource/inter/package.json')), 'files')
const fonts: PdfFontSource = async (face) =>
  new Uint8Array(await readFile(join(FONT_DIR, INTER_WOFF_FILES[face])))
const AT = '2026-10-12T10:00:00.000Z'

describe('export set file names', () => {
  it('names each found member by its file, else its name, unique ignoring case and safe', () => {
    const names = exportSetFileNames([
      { documentId: 'a', fileName: 'Plans.pdf', name: 'Plans (rev 3)' },
      { documentId: null, fileName: 'Lost.pdf', name: 'Lost.pdf' },
      { documentId: 'b', fileName: 'plans.PDF', name: 'Other' },
      { documentId: 'c', fileName: '', name: 'Site: North/East.' },
      { documentId: 'd', fileName: ' ', name: '' },
    ])
    expect([...names]).toEqual([
      ['a', 'Plans.pdf'],
      ['b', 'plans (2).pdf'],
      ['c', 'Site- North-East.pdf'],
      ['d', 'Untitled PDF.pdf'],
    ])
    expect(exportSetZipName('Tower A')).toBe('Tower A.zip')
  })
})

/** A one-page PDF and its document, the page labeled `label`. */
async function member(id: string, hex: string, label: string, link: PdfLinkAction) {
  const pdf = await PDFDocument.create()
  pdf.addPage([612, 792])
  const bytes = await pdf.save()
  const document: PdfDocument = createPdfDocument({
    assetId: hex.repeat(64),
    fileName: `${id}-source.pdf`,
    byteLength: bytes.length,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 215.9, heightMm: 279.4, rotation: 0 }],
    documentId: id,
  })
  document.name = id
  document.pages[0].label = label
  document.layers.push({ id: LINKS_LAYER_ID, name: 'Links', visible: true })
  const markup = {
    id: `${id}-link`,
    pageId: document.pages[0].id,
    kind: 'link',
    geometry: {
      shape: 'rectangle',
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 5, rotationDeg: 0 },
      action: link,
    },
    subject: 'Link',
    author: GUEST_MARKUP_AUTHOR,
    statusId: 'none',
    layerId: LINKS_LAYER_ID,
    comments: [],
    createdAt: AT,
    modifiedAt: AT,
    locked: false,
    style: defaultMarkupStyle('link'),
  } as unknown as PdfMarkup
  document.records.markups.push(markup)
  return { document, bytes }
}

/** The `/F` of every `/GoToR` link of the first page. */
async function remoteFiles(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes)
  const annots = pdf.getPage(0).node.lookupMaybe(PDFName.of('Annots'), PDFArray)
  return (annots?.asArray() ?? []).flatMap((ref) => {
    const dict = pdf.context.lookup(ref)
    if (!(dict instanceof PDFDict)) return []
    const action = dict.lookupMaybe(PDFName.of('A'), PDFDict)
    if (action?.get(PDFName.of('S'))?.toString() !== '/GoToR') return []
    const spec = action.lookup(PDFName.of('F'), PDFDict)
    return [(spec.lookup(PDFName.of('F')) as PDFString).decodeText()]
  })
}

describe('exportSetFiles', () => {
  it('writes cross-member links as /GoToR to the other exported file beside it', async () => {
    // Links saved with a desktop relative path: the exported files lie in one folder instead.
    const a = await member('arch', 'a', 'A-101', {
      kind: 'document',
      documentId: 'struct',
      fileName: 'Structure old.pdf',
      relativePath: '../Old/Structure.auxx',
      pageLabel: 'S-101',
      pageIndex: 0,
    })
    const b = await member('struct', 'b', 'S-101', {
      kind: 'document',
      documentId: 'arch',
      fileName: 'arch.pdf',
      pageIndex: 0,
    })
    const documents = new Map([
      ['arch', a],
      ['struct', b],
    ])
    const progress: (string | null)[] = []
    const result = await exportSetFiles({
      members: [
        { documentId: 'arch', fileName: 'Architecture.pdf', name: 'arch' },
        { documentId: null, fileName: 'Lost.pdf', name: 'Lost.pdf' },
        { documentId: 'struct', fileName: 'Structure.pdf', name: 'struct' },
      ],
      mode: 'annotations',
      document: async (id) => documents.get(id)?.document ?? null,
      assetBytes: async (assetId) =>
        [...documents.values()].find((m) => m.document.source.assetId === assetId)?.bytes ?? null,
      fonts,
      otherFileNames: new Map([['struct', 'Elsewhere.pdf']]),
      onProgress: (_done, _total, next) => progress.push(next),
    })
    expect(result.files.map((file) => file.name)).toEqual(['Architecture.pdf', 'Structure.pdf'])
    expect(result.skipped).toEqual(['Lost.pdf: not found'])
    expect(progress).toEqual(['arch', 'Lost.pdf', 'struct', null])
    expect(await remoteFiles(result.files[0].bytes)).toEqual(['Structure.pdf'])
    expect(await remoteFiles(result.files[1].bytes)).toEqual(['Architecture.pdf'])

    // The web: one .zip holding both; desktop: the folder.
    const zip = unzipSync(await zipExportedSet(result.files))
    expect(Object.keys(zip)).toEqual(['Architecture.pdf', 'Structure.pdf'])
    expect(zip['Structure.pdf']).toEqual(result.files[1].bytes)

    const saved: string[] = []
    expect(
      await saveExportedSet(
        { saveFile: async (_bytes, name, mime) => (saved.push(`${name} ${mime}`), true) },
        'Tower A',
        result.files,
      ),
    ).toBe(true)
    expect(saved).toEqual(['Tower A.zip application/zip'])
    const folders: string[] = []
    expect(
      await saveExportedSet(
        {
          saveFile: async () => false,
          saveFolder: async (title, files) => {
            folders.push(`${title}: ${files.map((f) => f.name).join(', ')}`)
            return null
          },
        },
        'Tower A',
        result.files,
      ),
    ).toBe(false)
    expect(folders).toEqual(['Export Tower A: Architecture.pdf, Structure.pdf'])
  })

  it("writes each member's own form values (pdf-forms.md, Sets)", async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([612, 792])
    pdf.getForm().createTextField('site').addToPage(page, { x: 50, y: 700, width: 200, height: 20 })
    const bytes = await pdf.save()
    const documents = new Map(
      ['north', 'south'].map((id) => {
        const document = createPdfDocument({
          assetId: 'c'.repeat(64),
          fileName: 'Permit.pdf',
          byteLength: bytes.length,
          pageCount: 1,
          pages: [{ sourceIndex: 0, widthMm: 215.9, heightMm: 279.4, rotation: 0 }],
          documentId: id,
        })
        document.records.formValues = { site: `Site ${id}` }
        return [id, document] as const
      }),
    )
    const result = await exportSetFiles({
      members: [...documents.keys()].map((id) => ({
        documentId: id,
        fileName: `${id}.pdf`,
        name: id,
      })),
      mode: 'annotations',
      document: async (id) => documents.get(id) ?? null,
      assetBytes: async () => bytes,
      fonts,
    })
    const values = await Promise.all(
      result.files.map(async (file) =>
        (await PDFDocument.load(file.bytes)).getForm().getTextField('site').getText(),
      ),
    )
    expect(values).toEqual(['Site north', 'Site south'])
  })

  it('stops with an AbortError when cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      exportSetFiles({
        members: [{ documentId: 'a', fileName: 'A.pdf', name: 'A' }],
        mode: 'flattened',
        document: async () => null,
        assetBytes: async () => null,
        fonts,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})
