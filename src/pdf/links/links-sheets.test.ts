/**
 * Links follow sheets: with the register, a link to a revision of a sheet opens the sheet's current
 * revision (a page link in this PDF, a page of a sheet file, a document link to a library PDF or a
 * sheet file); without it, unchanged.
 */
import { describe, expect, it } from 'vitest'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { batchLinkAction, batchLinkSheetTarget } from '../batch-link/review'
import type { PdfDocument } from '../model/document'
import type { PdfLinkAction } from '../model/link'
import { type PdfLinkRegister, resolveLinkAction } from './targets'

const C = 'c'.repeat(64)
const D = 'd'.repeat(64)
const sfC = sheetFileDocumentId(C)
const sfD = sheetFileDocumentId(D)
const pageC = sheetFilePageId(C, 0)
const pageD = sheetFilePageId(D, 0)

const arch = {
  documentId: 'arch',
  pages: [
    { id: 'arch-p1', label: 'A-101' },
    { id: 'arch-p2', label: 'A-201' },
  ],
  pageVersions: [],
} as unknown as Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions'>

const register = (...extra: ProjectSheet[]): PdfLinkRegister => ({
  sheets: [
    {
      id: 's1',
      number: 'A-201',
      revisions: [
        { issueId: 'issue-1', documentId: 'arch', pageId: 'arch-p2' },
        { issueId: 'issue-1', documentId: sfC, pageId: pageC, sha256: C },
      ],
    },
    ...extra,
  ],
  pages: (id) => (id === 'arch' ? arch.pages : null),
})
const library = { has: (id: string) => id === 'arch' || id === 'struct' }

describe('links follow sheets (PS-11)', () => {
  it('opens the current revision of a page link’s sheet; without the register, the page', () => {
    const action: PdfLinkAction = { kind: 'page', pageId: 'arch-p2' }
    expect(resolveLinkAction(arch, action, library, null, register())).toEqual({
      kind: 'page',
      documentId: sfC,
      pageId: pageC,
      view: null,
    })
    expect(resolveLinkAction(arch, action, library)).toEqual({
      kind: 'page',
      documentId: 'arch',
      pageId: 'arch-p2',
      view: null,
    })
    // A page that is no revision stays.
    expect(
      resolveLinkAction(arch, { kind: 'page', pageId: 'arch-p1' }, library, null, register()),
    ).toMatchObject({ documentId: 'arch', pageId: 'arch-p1' })
  })

  it('follows a page link to another file’s revision and a document link to a revision', () => {
    // Page id of a sheet file names its file.
    const struct = { documentId: 'struct', pages: [], pageVersions: [] } as never
    expect(
      resolveLinkAction(struct, { kind: 'page', pageId: 'arch-p2' }, library, null, register()),
    ).toMatchObject({ kind: 'page', documentId: sfC, pageId: pageC })
    expect(resolveLinkAction(struct, { kind: 'page', pageId: 'arch-p2' }, library)).toMatchObject({
      kind: 'missing',
    })
    // A document link to the library PDF's revision page (by label).
    const toArch: PdfLinkAction = {
      kind: 'document',
      documentId: 'arch',
      fileName: 'arch.pdf',
      pageLabel: 'A-201',
      pageIndex: 1,
    }
    expect(resolveLinkAction(struct, toArch, library, null, register())).toMatchObject({
      kind: 'page',
      documentId: sfC,
      pageId: pageC,
    })
    // Without the register: today's document follow.
    expect(resolveLinkAction(struct, toArch, library)).toEqual({
      kind: 'document',
      documentId: 'arch',
      pageLabel: 'A-201',
      pageIndex: 1,
    })
  })

  it('round trip: a Batch Link link to a revision opens the current one after a new revision', () => {
    const target = batchLinkSheetTarget({
      sheet: 'A-201',
      documentId: sfC,
      pageId: pageC,
      sheetId: 's1',
    })!
    const action = batchLinkAction('struct', target)
    expect(action).toEqual({
      kind: 'document',
      documentId: sfC,
      fileName: 'A-201.pdf',
      pageIndex: 0,
    })
    const struct = { documentId: 'struct', pages: [], pageVersions: [] } as never
    // The sheet file opens at its page without a register (no library entry needed).
    expect(resolveLinkAction(struct, action, library)).toEqual({
      kind: 'page',
      documentId: sfC,
      pageId: pageC,
      view: null,
    })
    const revised = register()
    revised.sheets = [
      {
        ...revised.sheets[0],
        revisions: [
          ...revised.sheets[0].revisions,
          { issueId: 'issue-1', documentId: sfD, pageId: pageD, sha256: D },
        ],
      },
    ]
    expect(resolveLinkAction(struct, action, library, null, revised)).toEqual({
      kind: 'page',
      documentId: sfD,
      pageId: pageD,
      view: null,
    })
    // A page link to the old sheet file page follows too.
    expect(
      resolveLinkAction(struct, { kind: 'page', pageId: pageC }, library, null, revised),
    ).toMatchObject({ documentId: sfD, pageId: pageD })
  })
})
