import { describe, expect, it } from 'vitest'
import { batchLinkReview, batchLinkTargets } from '../batch-link/review'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PdfSetMemberView } from './session'
import {
  openSetMembers,
  type SetScopeSession,
  setScopeDocuments,
  slipSheetSetMembers,
} from './set-scope'

function documentOf(id: string, labels: string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: (id.length % 2 ? 'a' : 'b').repeat(64),
    fileName: `${id}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
  })
  document.documentId = id
  document.name = `${id} (renamed)`
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

const view = (documentId: string | null, fileName: string): PdfSetMemberView => ({
  member: { documentId: documentId ?? `gone-${fileName}`, fileName },
  documentId,
  path: null,
  name: documentId ? `${documentId} (renamed)` : fileName,
})

describe('a set as the scope of a set-wide command', () => {
  const arch = documentOf('arch', ['A-101', 'A-201'])
  const struct = documentOf('struct', ['S-101'])
  const members = [
    view('arch', 'Architecture.pdf'),
    view(null, 'Lost.pdf'),
    view('struct', 'Structure'),
  ]

  it('opens the members found that are not open, in the background, and lists the rest', async () => {
    const open = new Map<string, PdfDocument>([['arch', arch]])
    const calls: [string, unknown][] = []
    const session: SetScopeSession = {
      get: (id) => (open.has(id) ? { document: open.get(id)! } : undefined),
      open: async (id, options) => {
        calls.push([id, options])
        if (id !== 'struct') return { status: 'refused', message: 'No.' }
        open.set(id, struct)
        return { status: 'opened' }
      },
    }
    expect(await openSetMembers(session, members)).toEqual(['Lost.pdf'])
    expect(calls).toEqual([['struct', { background: true }]])
    expect(await openSetMembers(session, [view('other', 'Other.pdf')])).toEqual(['other (renamed)'])
  })

  it('lists the open members in set order with the file names links name', () => {
    const scope = setScopeDocuments(members, (id) => ({ arch, struct })[id])
    expect(scope.documents.map((d) => d.documentId)).toEqual(['arch', 'struct'])
    expect([...scope.fileNames]).toEqual([
      ['arch', 'Architecture.pdf'],
      ['struct', 'Structure.pdf'],
    ])
    expect(scope.missing).toEqual(['Lost.pdf'])
    // Slip sheet on the set: each open member's current sheets.
    expect(slipSheetSetMembers(scope)).toEqual([
      { documentId: 'arch', name: 'arch (renamed)', pages: arch.pages },
      { documentId: 'struct', name: 'struct (renamed)', pages: struct.pages },
    ])
  })

  it('makes Batch Link targets across members document links naming the member’s file', () => {
    const scope = setScopeDocuments(members, (id) => ({ arch, struct })[id])
    const targets = batchLinkTargets(scope.documents, scope.fileNames)
    expect(targets.map((t) => [t.label, t.fileName])).toEqual([
      ['A-101', 'Architecture.pdf'],
      ['A-201', 'Architecture.pdf'],
      ['S-101', 'Structure.pdf'],
    ])
    const box = { center: { x: 100, y: 100 }, widthMm: 20, heightMm: 5, rotationDeg: 0 }
    // The index's callouts: each names the sheet and the member it resolved to.
    const callout = (text: string, documentId?: string) => ({
      id: `callout:${text}`,
      text,
      detail: null,
      sheet: text,
      boxMm: { minX: 90, minY: 97, maxX: 110, maxY: 103 },
      reference: text,
      hotspot: box,
      targets: [{ sheet: text, ...(documentId ? { documentId } : {}) }],
    })
    const rows = batchLinkReview(
      scope.documents,
      targets,
      new Map([
        [
          'arch',
          { callouts: new Map([['arch-p1', [callout('S-101', 'struct'), callout('A-201')]]]) },
        ],
        ['struct', { callouts: new Map([['struct-p1', [callout('A-101', 'arch')]]]) }],
      ]),
    )
    expect(rows.map((row) => [row.documentId, row.text, row.action])).toEqual([
      [
        'arch',
        'S-101',
        {
          kind: 'document',
          documentId: 'struct',
          fileName: 'Structure.pdf',
          pageLabel: 'S-101',
          pageIndex: 0,
        },
      ],
      ['arch', 'A-201', { kind: 'page', pageId: 'arch-p2' }],
      [
        'struct',
        'A-101',
        {
          kind: 'document',
          documentId: 'arch',
          fileName: 'Architecture.pdf',
          pageLabel: 'A-101',
          pageIndex: 0,
        },
      ],
    ])
    // Without a set the document's name names the file, as before.
    expect(batchLinkTargets([struct])[0].fileName).toBeUndefined()
  })
})
