import { describe, expect, it, vi } from 'vitest'
import type { JobRunner } from '../../jobs'
import { createDocumentSource } from '../compare/document-source'
import { PROJECT_ID, projectFixture, SHEETS, sha } from '../store/project-test-fixtures'
import {
  createOverlayDocument,
  exportOverlayFile,
  OVERLAY_PROJECT_REFUSAL,
  type OverlayRequest,
  type OverlaySession,
  overlayWriterInputThrough,
} from '.'

const TAB = `sheets.${PROJECT_ID}`

/** The fixture's project tab; S-201's Rev 1 lies 5 mm up from the revision before it. */
async function projectSource(files: Record<string, Uint8Array>) {
  const fixture = await projectFixture()
  const project = {
    ...fixture.project,
    sheets: fixture.project.sheets!.map((sheet) =>
      sheet.id === SHEETS.s
        ? {
            ...sheet,
            revisions: [
              sheet.revisions[0],
              {
                ...sheet.revisions[1],
                alignment: {
                  fromRevision: 'page-2-old',
                  transform: { scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 5 } },
                  method: 'grid' as const,
                  residualMm: 0.1,
                  confidence: 'auto-good' as const,
                },
              },
            ],
          }
        : sheet,
    ),
  }
  const store = fixture.open({ documentId: TAB, project: () => project })
  await store.ready
  return createDocumentSource({
    sessionDocuments: [],
    sessionFile: async () => null,
    projectTabs: [
      {
        documentId: TAB,
        projectId: PROJECT_ID,
        project,
        view: store.viewOf(),
        revisions: (ref) => store.sheetRevisions(ref),
      },
    ],
    sheetFile: async (_projectId, sha256) => files[sha256] ?? null,
  })
}

const request: OverlayRequest = {
  rows: [
    { page: { documentId: TAB, pageId: 'page-2' }, color: '#ff0000' },
    { page: { documentId: TAB, pageId: 'page-2-old' }, color: '#0000ff' },
  ],
  bringMarkups: false,
}

describe('Overlay Pages on project sheets', () => {
  it('reads each revision’s sheet file, aligned by the register', async () => {
    const source = await projectSource({
      [sha(2)]: new Uint8Array([2]),
      [sha(20)]: new Uint8Array([20]),
    })
    const input = await overlayWriterInputThrough(source, request)
    if (typeof input === 'string') throw new Error(input)
    expect(input.files).toEqual([new Uint8Array([2]), new Uint8Array([20])])
    expect(input.layers.map((layer) => [layer.file, layer.pageIndex, layer.color])).toEqual([
      [0, 0, '#ff0000'],
      [1, 0, '#0000ff'],
    ])
    // The earlier revision onto the newer one: moved 5 mm up.
    expect(input.layers[1].transform).toEqual([1, 0, -0, 1, 0, 5])
  })

  it('refuses a sheet file that is not stored, and a page that is not open', async () => {
    const source = await projectSource({ [sha(2)]: new Uint8Array([2]) })
    expect(await overlayWriterInputThrough(source, request)).toMatch(/not stored on this device/)
    expect(
      await overlayWriterInputThrough(source, {
        ...request,
        rows: [request.rows[0], { page: { documentId: TAB, pageId: 'gone' }, color: '#000000' }],
      }),
    ).toBe('A picked page is no longer open.')
  })

  it('never makes a library PDF of project pages (SH5)', async () => {
    const session = {} as OverlaySession
    expect(await createOverlayDocument(session, request, { viewOnly: (id) => id === TAB })).toEqual(
      { status: 'refused', message: OVERLAY_PROJECT_REFUSAL },
    )
  })

  it('Export overlay as PDF… writes the overlay as a file named after its sources (SH5)', async () => {
    const source = await projectSource({
      [sha(2)]: new Uint8Array([2]),
      [sha(20)]: new Uint8Array([20]),
    })
    const run = vi.fn(async () => ({ status: 'done' as const, bytes: new Uint8Array([9]) }))
    const runner = { run } as unknown as JobRunner
    const written = await exportOverlayFile(source, request, { runner })
    expect(written).toEqual({
      status: 'written',
      bytes: new Uint8Array([9]),
      fileName: expect.stringMatching(/^Overlay of .+\.pdf$/),
    })
    expect(run).toHaveBeenCalledTimes(1)
    const missing = await projectSource({ [sha(2)]: new Uint8Array([2]) })
    expect(await exportOverlayFile(missing, request, { runner })).toEqual({
      status: 'refused',
      message: expect.stringMatching(/not stored on this device/),
    })
  })
})
