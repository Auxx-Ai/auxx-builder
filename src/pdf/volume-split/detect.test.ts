import { describe, expect, it } from 'vitest'
import { createProjectDocument } from '../../persistence/project-document'
import { testIndex } from '../auto-setup/test-fixtures'
import { testLine } from '../commands/test-fixtures'
import type { DocumentIndex } from '../drawing-index/index-view'
import { autoSetupMark } from '../model/auto-setup-mark'
import type { PdfDocument } from '../model/document'
import { createCalibration, createPdfDocument, defaultMeasureFormat } from '../model/factory'
import { volumeDisciplinesOf, volumeHasWork, volumeKeyOf, volumeSplitOf } from './detect'

/* Detection of a volume's split by discipline. */

/** A volume of one page per sheet number (null: no number), pages `p1`…, all in title blocks. */
function volume(numbers: readonly (string | null)[], name = 'Vol 2.pdf') {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: name,
    byteLength: 10,
    pageCount: numbers.length,
    pages: numbers.map((_, i) => ({ sourceIndex: i, widthMm: 914, heightMm: 610, rotation: 0 })),
    documentId: 'vol-2',
  })
  document.pages.forEach((page, i) => {
    page.id = `p${i + 1}`
  })
  const base = testIndex(
    document,
    numbers.map((sheetNumber, i) => ({ pageId: `p${i + 1}`, sheetNumber })),
  )
  const index: DocumentIndex = {
    ...base,
    sheets: (base.sheets ?? []).map((sheet) => ({
      ...sheet,
      titleBlockMm: { minX: 800, minY: 0, maxX: 914, maxY: 610 },
    })),
  }
  return { document, index }
}

const summary = (document: PdfDocument, index: DocumentIndex) =>
  volumeSplitOf(document, index)?.groups.map((group) => [
    group.key,
    group.pageIds.map((id) => Number(id.slice(1))),
  ])

describe('volumeKeyOf', () => {
  it('reads designators, modifiers and prefixes outside the UDS table', () => {
    expect(volumeKeyOf('G-001')).toBe('general')
    expect(volumeKeyOf('CS-1')).toBe('general')
    expect(volumeKeyOf('FA-101')).toBe('fire alarm')
    expect(volumeKeyOf('FP-101')).toBe('fire protection')
    expect(volumeKeyOf('AD-101')).toBe('architectural')
    expect(volumeKeyOf('S2.09')).toBe('structural')
    expect(volumeKeyOf('EP-201')).toBe('electrical')
    expect(volumeKeyOf('AV-101')).toBe('prefix:AV')
    expect(volumeKeyOf('K-101')).toBe('prefix:K')
    expect(volumeKeyOf('3')).toBeNull()
    expect(volumeKeyOf(null)).toBeNull()
  })
})

describe('volumeSplitOf', () => {
  it('splits a G/A/S volume into three files with names, disciplines and sheet ranges', () => {
    const { document, index } = volume([
      'G-001',
      'G-002',
      'A-101',
      'A-102',
      'A-201',
      'S-101',
      'S-201',
    ])
    const split = volumeSplitOf(document, index)
    expect(split?.state).toBe('ready')
    expect(split?.blocked).toBeUndefined()
    expect(split?.groups).toEqual([
      {
        key: 'general',
        name: 'Vol 2 – General',
        discipline: 'general',
        pageIds: ['p1', 'p2'],
        firstSheet: 'G-001',
        lastSheet: 'G-002',
        notes: [],
      },
      {
        key: 'architectural',
        name: 'Vol 2 – Architectural',
        discipline: 'architectural',
        pageIds: ['p3', 'p4', 'p5'],
        firstSheet: 'A-101',
        lastSheet: 'A-201',
        notes: [],
      },
      {
        key: 'structural',
        name: 'Vol 2 – Structural',
        discipline: 'structural',
        pageIds: ['p6', 'p7'],
        firstSheet: 'S-101',
        lastSheet: 'S-201',
        notes: [],
      },
    ])
  })

  it('makes one file of a discipline in two runs (A/S/A, VS10)', () => {
    const { document, index } = volume(['A-101', 'A-102', 'S-101', 'S-102', 'A-501', 'A-502'])
    expect(summary(document, index)).toEqual([
      ['architectural', [1, 2, 5, 6]],
      ['structural', [3, 4]],
    ])
    const architectural = volumeSplitOf(document, index)?.groups[0]
    expect([architectural?.firstSheet, architectural?.lastSheet]).toEqual(['A-101', 'A-502'])
  })

  it('keeps a stray sheet with the run around it, with a note (VS4)', () => {
    const { document, index } = volume(['M-101', 'M-102', 'E-101', 'A-501', 'E-102', 'E-103'])
    const split = volumeSplitOf(document, index)
    expect(summary(document, index)).toEqual([
      ['mechanical', [1, 2]],
      ['electrical', [3, 4, 5, 6]],
    ])
    expect(split?.groups[1].notes).toEqual(['A-501 on page 4 kept here (1 stray sheet)'])
  })

  it('keeps a single sheet of a discipline at the end of the volume with the run before it', () => {
    const { document, index } = volume(['E-101', 'E-102', 'P-101', 'P-102', 'FA-101'])
    const split = volumeSplitOf(document, index)
    expect(summary(document, index)).toEqual([
      ['electrical', [1, 2]],
      ['plumbing', [3, 4, 5]],
    ])
    expect(split?.groups[1].notes).toEqual(['FA-101 on page 5 kept here (1 stray sheet)'])
  })

  it('puts a leading unnumbered cover with General, unnumbered pages with the run before', () => {
    const { document, index } = volume([null, 'G-001', 'A-101', null, 'A-102', 'S-101', 'S-102'])
    expect(summary(document, index)).toEqual([
      ['general', [1, 2]],
      ['architectural', [3, 4, 5]],
      ['structural', [6, 7]],
    ])
    const general = volumeSplitOf(document, index)?.groups[0]
    expect([general?.firstSheet, general?.lastSheet]).toEqual(['G-001', 'G-001'])
  })

  it('puts a leading cover with the first run when there is no General', () => {
    const { document, index } = volume([null, 'A-101', 'A-102', 'S-101', 'S-102'])
    expect(summary(document, index)).toEqual([
      ['architectural', [1, 2, 3]],
      ['structural', [4, 5]],
    ])
  })

  it('keeps a lone General sheet as its own file (VS3)', () => {
    const { document, index } = volume(['G-001', 'A-101', 'A-102', 'S-101', 'S-102'])
    expect(summary(document, index)?.map(([key]) => key)).toEqual([
      'general',
      'architectural',
      'structural',
    ])
  })

  it('makes a file of a prefix outside the UDS table shared by two sheets (VS9)', () => {
    const { document, index } = volume(['A-101', 'A-102', 'AV-101', 'AV-102', 'E-101', 'E-102'])
    const split = volumeSplitOf(document, index)
    expect(summary(document, index)).toEqual([
      ['architectural', [1, 2]],
      ['prefix:AV', [3, 4]],
      ['electrical', [5, 6]],
    ])
    expect(split?.groups[1]).toMatchObject({ name: 'Vol 2 – AV', discipline: 'other' })
  })

  it('keeps a prefix of a single sheet with the run around it', () => {
    const { document, index } = volume(['A-101', 'A-102', 'AV-101', 'E-101', 'E-102'])
    const split = volumeSplitOf(document, index)
    expect(summary(document, index)).toEqual([
      ['architectural', [1, 2, 3]],
      ['electrical', [4, 5]],
    ])
    expect(split?.groups[0].notes).toEqual(['AV-101 on page 3 kept here (1 stray sheet)'])
  })

  it('offers nothing for a volume of one discipline, or not a drawing set', () => {
    const one = volume(['A-101', 'A-102', 'A-103', null])
    expect(volumeSplitOf(one.document, one.index)).toBeNull()

    const stray = volume(['A-101', 'S-101', 'A-102'])
    expect(volumeSplitOf(stray.document, stray.index)).toBeNull()

    const letters = volume(['A-101', 'A-102', 'S-101', 'S-102'])
    const notSet = { ...letters.index, sheets: testIndex(letters.document).sheets }
    expect(volumeSplitOf(letters.document, notSet)).toBeNull()
  })

  it('is indexing while the sheet pass has pages to read', () => {
    const { document, index } = volume(['A-101', 'A-102', 'S-101', 'S-102'])
    const partial: DocumentIndex = { ...index, state: 'partial', sheets: null }
    expect(volumeSplitOf(document, partial)).toEqual({ state: 'indexing', groups: [] })
    const none: DocumentIndex = { ...index, state: 'none', sheets: null }
    expect(volumeSplitOf(document, none)).toBeNull()
    expect(volumeSplitOf(document, none, { indexing: true })?.state).toBe('indexing')
  })

  it('notes a discipline bookmark that opens a page of another group', () => {
    const { document, index } = volume(['A-101', 'A-102', null, 'S-101', 'S-102'])
    const split = volumeSplitOf(document, index, {
      bookmarks: [
        { title: 'ARCHITECTURAL', depth: 0, pageIndex: 0 },
        { title: 'Structural Drawings', depth: 0, pageIndex: 2 },
      ],
    })
    expect(split?.groups[0].notes).toEqual(['The bookmark “Structural Drawings” opens page 3'])
    expect(split?.groups[1].notes).toEqual([])

    document.records.outline = [
      { id: 'o1', title: 'STRUCTURAL', pageId: null, depth: 0 },
      { id: 'o2', title: 'A-102', pageId: 'p2', depth: 1 },
      {
        id: 'o3',
        title: 'Electrical',
        pageId: 'p4',
        depth: 0,
        autoSetup: autoSetupMark('bookmarks', 'x'),
      },
    ]
    expect(volumeSplitOf(document, index)?.groups[0].notes).toEqual([
      'The bookmark “STRUCTURAL” opens page 2 (A-102)',
    ])
  })

  it('is blocked by work on the volume (VS5)', () => {
    const { document, index } = volume(['A-101', 'A-102', 'S-101', 'S-102'])
    document.records.markups = [{ ...testLine('m1'), pageId: 'p1' }]
    expect(volumeSplitOf(document, index)?.blocked).toBe('work')
  })
})

describe('volumeHasWork', () => {
  const calibration = (pageId: string) =>
    createCalibration(
      {
        pageId,
        ratio: 96,
        source: { kind: 'preset', presetId: 'x' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'c1',
    )

  it('counts hand-made records and not what Auto-setup made or the file brought', () => {
    const { document } = volume(['A-101', 'S-101'])
    expect(volumeHasWork(document)).toBe(false)

    const marked = { ...testLine('m1'), pageId: 'p1', autoSetup: autoSetupMark('links', 'k') }
    const imported = {
      ...testLine('m2'),
      pageId: 'p1',
      imported: { annotationRef: '12 0 R', nm: null, extra: '<<>>', editedSinceImport: false },
    }
    document.records.markups = [marked, imported]
    document.records.calibrations = [
      { ...calibration('p1'), autoSetup: autoSetupMark('page-scales', 'p1') },
    ]
    document.pages[0].autoSetup = autoSetupMark('labels', 'p1')
    document.pages[0].label = 'A-101'
    expect(volumeHasWork(document)).toBe(false)

    expect(
      volumeHasWork({ ...document, records: { ...document.records, markups: [testLine()] } }),
    ).toBe(true)
    const edited = { ...imported, imported: { ...imported.imported, editedSinceImport: true } }
    expect(
      volumeHasWork({ ...document, records: { ...document.records, markups: [edited] } }),
    ).toBe(true)
    expect(
      volumeHasWork({
        ...document,
        records: { ...document.records, calibrations: [calibration('p2')] },
      }),
    ).toBe(true)
    expect(
      volumeHasWork({ ...document, pageVersions: [{ ...document.pages[1], id: 'old' }] }),
    ).toBe(true)
  })

  it('counts page labels set by hand when the file’s labels are known', () => {
    const { document } = volume(['A-101', 'S-101'])
    document.pages[1].label = 'Structural'
    expect(volumeHasWork(document)).toBe(false)
    expect(volumeHasWork(document, null, { fileLabels: [null, 'Structural'] })).toBe(false)
    expect(volumeHasWork(document, null, { fileLabels: [null, null] })).toBe(true)
  })

  it('counts findings and sheet links of the project naming the volume', () => {
    const { document } = volume(['A-101', 'S-101'])
    const project = createProjectDocument({ name: 'Tower' })
    expect(volumeHasWork(document, project)).toBe(false)
    const link = {
      id: 'l1',
      kind: 'sheet' as const,
      pdf: { documentId: 'other', pageId: 'x' },
      to: { documentId: 'vol-2', pageId: 'p1' },
      assetId: 'a',
      toAssetId: 'b',
      transform: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number],
    }
    expect(volumeHasWork(document, { ...project, sheetLinks: [link] })).toBe(true)
    expect(
      volumeHasWork(document, {
        ...project,
        sheetLinks: [{ ...link, to: { documentId: 'other', pageId: 'y' } }],
      }),
    ).toBe(false)
  })
})

describe('volumeDisciplinesOf', () => {
  it('lists the member disciplines, the most frequent first', () => {
    const { index } = volume([
      'G-001',
      'E-101',
      'E-102',
      'FA-101',
      'FA-102',
      'FA-103',
      'AV-1',
      null,
    ])
    expect(volumeDisciplinesOf(index)).toEqual(['fire-alarm', 'electrical', 'general', 'other'])
  })
})
