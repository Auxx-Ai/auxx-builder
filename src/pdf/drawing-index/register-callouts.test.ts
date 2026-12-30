/**
 * Callout targets from the register: the register's keys resolve a page's raw candidates to the
 * same callouts as the set members' stored sheet numbers, naming the sheet and its current
 * revision; a register of sheet files is read without opening a member, and a new revision moves
 * only the target page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { textRun } from '../drawing/test-fixtures'
import type { DrawingView } from '../drawing/views'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { configureDrawingIndex, indexKey } from './cache'
import { calloutReading, type SetCalloutKeysDeps, setCalloutKeys } from './callout-reading'
import {
  calloutTargets,
  documentTargetKeys,
  knownSetCalloutKeys,
  readCalloutCandidates,
  resolveCallouts,
  targetKey,
} from './callout-resolver'
import { type IndexedCallout, PASS_VERSIONS, sheetContext, viewsBasis } from './passes'
import {
  registerCalloutKeys,
  registerCalloutViews,
  registerOfCalloutKeys,
} from './register-callouts'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const TITLE_BLOCK = box(780, 15, 900, 300)
const sheetRead = (number: string) => ({
  sheetNumber: { text: number, boxMm: box(860, 95, 890, 110) },
  title: null,
  scale: null,
  confidence: 'high' as const,
  titleBlockMm: TITLE_BLOCK,
})

// Never the project view's stand-in asset (`'a'.repeat(64)`), which no index key may use.
const hex = (c: string) => `${c.repeat(63)}1`
const SF_C = hex('c')
const SF_D = hex('d')

/** A library PDF whose pages are the given sheets, their sheet entries stored. */
async function member(
  store: ReturnType<typeof memoryDrawingIndexStore>,
  documentId: string,
  asset: string,
  numbers: readonly string[],
): Promise<PdfDocument> {
  const document = createPdfDocument({
    documentId,
    name: documentId,
    assetId: asset,
    fileName: `${documentId}.pdf`,
    byteLength: 1,
    pageCount: numbers.length,
    pages: numbers.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 914,
      heightMm: 610,
      rotation: 0 as const,
    })),
  })
  document.pages.forEach((page, i) => {
    page.id = `${documentId}-p${i + 1}`
  })
  const context = sheetContext(asset, document.pages)
  for (const [i, number] of numbers.entries())
    await store.put(
      { assetId: asset, sourceIndex: i, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
      { context, sheet: sheetRead(number), layout: null },
    )
  return document
}

const sheet = (id: string, number: string, ...pages: [string, string][]): ProjectSheet => ({
  id,
  number,
  revisions: pages.map(([documentId, pageId]) => ({
    documentId,
    pageId,
    issueId: 'issue-1',
    ...(documentId.startsWith('sf-') ? { sha256: documentId.slice(3) } : {}),
  })),
})

/** What a callout is, without where it lands. */
const shape = (callouts: readonly IndexedCallout[]) =>
  callouts.map((c) => ({
    id: c.id,
    reference: c.reference,
    sheet: c.sheet,
    detail: c.detail,
    targets: c.targets.map((t) => ({ sheet: t.sheet, documentId: t.documentId })),
  }))

describe('register callout keys (PS-11)', () => {
  afterEach(() => {
    configureDrawingIndex(null)
  })

  async function fixture() {
    const store = memoryDrawingIndexStore()
    configureDrawingIndex(store)
    const front = await member(store, 'front', hex('f'), ['F-001'])
    const arch = await member(store, 'arch', hex('a'), ['A-101', 'A-201'])
    const struct = await member(store, 'struct', hex('b'), ['S-201'])
    const candidates = readCalloutCandidates(
      [
        textRun('SEE A-201', 100, 400),
        textRun('5/S-201', 100, 380),
        textRun('3/A-101 TYP.', 100, 360),
        textRun('NOT A-999', 100, 340),
      ],
      0,
    )
    await store.put(indexKey(front, front.pages[0].id, 'callouts')!, candidates)
    const documents = new Map([front, arch, struct].map((d) => [d.documentId, d]))
    const project = {
      members: [{ documentId: 'front' }, { documentId: 'arch' }, { documentId: 'struct' }],
    }
    const library = {
      projectsContaining: async () => [{ id: 'p1', name: 'P1' }],
      readProject: async () => project,
    } as unknown as SetCalloutKeysDeps['library']
    const document = vi.fn(async (id: string) => documents.get(id) ?? null)
    return { store, front, arch, struct, candidates, library, document, project }
  }

  it('resolves the same callouts as the members’ stored sheet numbers, naming the sheet', async () => {
    const { front, candidates, library, document } = await fixture()
    const setKeys = await setCalloutKeys('front', { library, document })
    expect(setKeys.map((k) => [k.sheet, k.documentId])).toEqual([
      ['A-101', 'arch'],
      ['A-201', 'arch'],
      ['S-201', 'struct'],
    ])
    const sheets = [
      sheet('s0', 'F-001', ['front', 'front-p1']),
      sheet('s1', 'A-101', ['arch', 'arch-p1']),
      sheet('s2', 'A-201', ['arch', 'arch-p2']),
      sheet('s3', 'S-201', ['struct', 'struct-p1']),
      { ...sheet('s4', '092900', ['arch', 'arch-p1']), kind: 'spec' as const },
    ]
    const registerKeys = registerCalloutKeys(sheets, { leaveOut: 'front' })
    // The front's own sheet is left out, the spec section is a spec key; memoised by the register.
    expect(registerKeys.map((k) => k.sheetId)).toEqual(['s1', 's2', 's3', 's4'])
    expect(registerKeys.map((k) => k.spec ?? false)).toEqual([false, false, false, true])
    expect(registerCalloutKeys(sheets, { leaveOut: 'front' })).toBe(registerKeys)
    expect(registerOfCalloutKeys(registerKeys)).toBe(sheets)

    const labels = front.pages.map((p) => p.label)
    const own = { ...front, pages: front.pages } as PdfDocument
    const index = {
      layouts: [],
      sheets: [{ pageId: own.pages[0].id, number: 1, ...sheetRead('F-001') }],
    } as never
    const bySet = resolveCallouts(
      candidates,
      calloutTargets(documentTargetKeys(index, labels, setKeys)),
      TITLE_BLOCK,
    )
    const byRegister = resolveCallouts(
      candidates,
      calloutTargets(documentTargetKeys(index, labels, registerKeys)),
      TITLE_BLOCK,
    )
    expect(bySet.map((c) => c.reference)).toEqual(['A-201', '5/S-201', '3/A-101'])
    expect(shape(byRegister)).toEqual(shape(bySet))
    expect(byRegister.map((c) => c.targets.map((t) => [t.sheetId, t.pageId]))).toEqual([
      [['s2', 'arch-p2']],
      [['s3', 'struct-p1']],
      [['s1', 'arch-p1']],
    ])
  })

  it('reads a register of sheet files without opening a member, at the current revision', async () => {
    const { store, front, library, document } = await fixture()
    const sfC = sheetFileDocumentId(SF_C)
    const sheets = [
      sheet('s0', 'F-001', ['front', 'front-p1']),
      sheet('s1', 'A-101', ['arch', 'arch-p1']),
      sheet('s2', 'A-201', ['arch', 'arch-p2'], [sfC, sheetFilePageId(SF_C, 0)]),
      sheet('s3', 'S-201', ['struct', 'struct-p1']),
    ]
    // The sheet file's views, stored by its content key.
    const stored = sheetRead('A-201')
    const view = { id: 'v5', number: '5', boxMm: box(10, 10, 100, 100) }
    await store.put(
      { assetId: SF_C, sourceIndex: 0, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
      { context: 'intake', sheet: stored, layout: null },
    )
    await store.put(
      { assetId: SF_C, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: viewsBasis(stored as never), views: [view] },
    )
    const register = vi.fn(async () => ({ projectId: 'p1', sheets }))
    const keys = await setCalloutKeys('front', { library, document, register })
    expect(document).not.toHaveBeenCalled()
    expect(register).toHaveBeenCalledWith('front')
    expect(knownSetCalloutKeys('front')).toBe(keys)

    const reading = await calloutReading(front, keys)
    const callouts = reading.callouts.get(front.pages[0].id)!
    expect(
      callouts.map((c) => [c.reference, c.targets[0].documentId, c.targets[0].pageId]),
    ).toEqual([
      ['A-201', sfC, sheetFilePageId(SF_C, 0)],
      ['5/S-201', 'struct', 'struct-p1'],
      ['3/A-101', 'arch', 'arch-p1'],
    ])
    expect(reading.sheets).toBe(sheets)
    expect([...(reading.targetViews ?? new Map()).keys()]).toEqual([
      `${sfC}:${sheetFilePageId(SF_C, 0)}`,
    ])
    const views = await registerCalloutViews(keys)
    const a201 = keys.find((k) => k.sheetId === 's2')!
    expect(views.get(targetKey(a201))).toEqual([view as unknown as DrawingView])

    // A new revision: the same candidates (same entry) resolve to the same callouts, only the
    // target page moves.
    const sfD = sheetFileDocumentId(SF_D)
    const revised = sheets.map((s) =>
      s.id === 's2'
        ? {
            ...s,
            revisions: [
              ...s.revisions,
              {
                documentId: sfD,
                pageId: sheetFilePageId(SF_D, 0),
                sha256: SF_D,
                issueId: 'issue-1',
              },
            ],
          }
        : s,
    )
    const candidatesKey = indexKey(front, front.pages[0].id, 'callouts')
    const next = await setCalloutKeys('front', {
      library,
      document,
      register: async () => ({ projectId: 'p1', sheets: revised }),
    })
    const after = (await calloutReading(front, next)).callouts.get(front.pages[0].id)!
    expect(indexKey(front, front.pages[0].id, 'callouts')).toEqual(candidatesKey)
    expect(shape(after)).toEqual(
      shape(callouts).map((c) =>
        c.reference === 'A-201' ? { ...c, targets: [{ sheet: 'A-201', documentId: sfD }] } : c,
      ),
    )
    expect(after[0].targets[0].pageId).toBe(sheetFilePageId(SF_D, 0))
  })

  it('keeps the member scan when the register names no sheet file', async () => {
    const { library, document, project } = await fixture()
    Object.assign(project, {
      sheets: [sheet('s1', 'A-101', ['arch', 'arch-p1'])],
    })
    const keys = await setCalloutKeys('front', { library, document })
    expect(keys.every((k) => k.sheetId === undefined)).toBe(true)
    expect(document).toHaveBeenCalledTimes(2)
    // Without a `register` dep, a set whose register names sheet files gives its keys.
    Object.assign(project, {
      sheets: [sheet('s1', 'A-101', [sheetFileDocumentId(SF_C), sheetFilePageId(SF_C, 0)])],
    })
    document.mockClear()
    const fromSet = await setCalloutKeys('front', { library, document })
    expect(fromSet.map((k) => [k.sheet, k.sheetId])).toEqual([['A-101', 's1']])
    expect(document).not.toHaveBeenCalled()
  })
})
