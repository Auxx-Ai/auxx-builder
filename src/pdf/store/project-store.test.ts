/**
 * The project store: a valid view of the scroll with the loaded sheets' records and the full setup;
 * edits written back to the right sheets with subject and style stripped; one history across
 * sheets; loading, autosave, compare-and-swap conflicts; lazy cascades on load; content, references
 * and capabilities.
 */
import { describe, expect, it, vi } from 'vitest'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { deleteLayersMutation, setZonesLayerVisibleMutation } from '../commands/layers'
import { deleteMarkupsMutation } from '../commands/markups'
import { editMeasurementTypeMutation } from '../commands/measurement-types'
import { reconcilePdfDocument } from '../commands/reconcile'
import { clonePdfDocument, PDF_SCHEMA_VERSION, type PdfDocument } from '../model/document'
import { defaultMarkupStyle, type PdfMarkup } from '../model/markup'
import { newLinkMarkup } from '../links/commands'
import { validatePdfDocument } from '../model/validation'
import { READ_ONLY_SET_MESSAGE } from '../model/page-versions'
import { revisionSnapshotId } from '../revisions/snapshot'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import type { PdfReader } from '../../integrations/pdf'
import { cachedSheetPageInfo } from './project-pages'
import { sheetStoreFor } from './factory'
import { revisionFlagsOf } from './project-alignment'
import { readSheetRecords, settleSheetRecords, stripSheetMarkup } from './project-content'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectRegisterState } from './project-history'
import { projectDocumentRegisterSource } from './project-register-source'
import {
  PROJECT_STORE_CAPABILITIES,
  PROJECT_VIEW_MESSAGES,
  type RegisterStepChange,
  scopedProjectStore,
} from './project-store'
import type { ProjectScrollFilter, ProjectSheetContent } from './project-types'
import {
  PROJECT_ID,
  type ProjectFixture,
  projectFixture,
  SHEETS,
  SPEC,
  sha,
  specSectionFixture,
} from './project-test-fixtures'
import { PROJECT_EMPTY_PAGE_ID, projectViewMeta } from './project-view'
import { sheetStoreUnavailableMessage } from './types'

const ids = (list: readonly { id: string }[]) => list.map((item) => item.id)
const measurementIds = (document: PdfDocument) =>
  document.records.markups.filter((markup) => 'typeId' in markup).map((markup) => markup.id)

/** A link as the mis-stamped sheets saved it: an opacity, no fill opacity. */
function linkWithoutFillOpacity() {
  const style: Record<string, unknown> = { ...defaultMarkupStyle('link'), opacity: 0.7 }
  delete style.fillOpacity
  return {
    ...newLinkMarkup(
      'page-1',
      {
        shape: 'rectangle',
        box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      },
      { kind: 'url', url: 'https://a.b/' },
      { id: 'generated-link', author: 'A', now: '2026-11-05T00:00:00.000Z' },
    ),
    style,
  } as unknown as PdfMarkup
}

async function opened(load: readonly string[] = [SHEETS.a, SHEETS.s, SHEETS.m]) {
  const fixture = await projectFixture()
  const store = fixture.open()
  await store.ready
  await store.load(load)
  return { ...fixture, store }
}

describe('the project store: pages and the view', () => {
  it('is built by the factory and lists the register sheets as pages', async () => {
    const fixture = await projectFixture()
    const store = sheetStoreFor({
      kind: 'project',
      projectId: PROJECT_ID,
      project: () => fixture.project,
      setup: {
        read: () => ({ setup: fixture.setup, setupRevision: 0 }),
        write: async () => 'saved',
      },
      storage: fixture.storage,
      content: { readerOf: () => null },
      pageInfo: { pageInfo: (id) => fixture.pageInfo.get(id) ?? null },
    })
    expect(store.mode).toBe('project')
    expect(store.capabilities).toBe(PROJECT_STORE_CAPABILITIES)
    const view = store.viewOf()
    expect(view.pages.map((page) => [page.id, page.label, page.sourceIndex])).toEqual([
      ['page-1', 'A-101', 0],
      ['page-2', 'S-201', 1],
      ['page-3', 'M-301', 2],
    ])
    expect(view.pages[1].issue).toEqual({ name: 'Bulletin 1', date: '2026-10-01' })
    expect(view.source.pageCount).toBe(3)
    // Nothing loaded yet: a valid view without records.
    expect(view.records.markups).toEqual([])
    expect(validatePdfDocument(view)).toEqual([])
  })

  it('holds the loaded sheets’ records in register order with the full setup, and validates', async () => {
    const { store, single } = await opened()
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    expect(ids(view.records.markups)).toEqual(ids(single.records.markups))
    expect(view.records.measurementTypes).toEqual(single.records.measurementTypes)
    expect(view.layers).toEqual(single.layers)
    expect(view.markupStatuses).toEqual(single.markupStatuses)
    expect(view.records.calibrations).toEqual(single.records.calibrations)
    // Subject and style resolved from the condition (SH10): as the single document has them.
    expect(view.records.markups).toEqual(single.records.markups)
  })

  it('has its records and lists frozen, as a committed document has (FCP-2)', async () => {
    const { store } = await opened()
    const view = store.viewOf()
    for (const held of [
      view.pages,
      view.records,
      view.records.markups,
      view.records.groups,
      view.records.calibrations,
    ])
      expect(Object.isFrozen(held)).toBe(true)
    expect(store.viewOf()).toBe(view)
    expect(validatePdfDocument(clonePdfDocument(view))).toEqual([])
  })

  it('survives reconcile: no reference dropped, nothing changed', async () => {
    const { store } = await opened()
    const view = store.viewOf()
    const candidate = clonePdfDocument(view)
    reconcilePdfDocument(view, candidate)
    expect(candidate).toEqual(view)
  })

  it('filters and orders the scroll; a named sheet outside it still comes in', async () => {
    const { store } = await opened()
    store.setScroll({ disciplines: ['structural', 'architectural'], order: 'discipline' })
    expect(store.scroll().map((ref) => ref.sheetId)).toEqual([SHEETS.a, SHEETS.s])
    store.setScroll({ issueIds: ['bulletin-1'] })
    expect(store.scroll().map((ref) => ref.pageId)).toEqual(['page-2'])
    // The view a pane shows: the scroll only, with its sheets' records.
    expect(store.viewOf().pages.map((page) => page.id)).toEqual(['page-2'])
    expect(new Set(store.viewOf().records.markups.map((markup) => markup.pageId))).toEqual(
      new Set(['page-2']),
    )
    expect(store.viewOf(store.scroll()).pages.map((page) => page.id)).toEqual(['page-2'])
    // A command still reaches a loaded sheet outside the scroll.
    const outside = store.query.markups().find((markup) => markup.pageId === 'page-1')!
    expect(store.run(deleteMarkupsMutation([outside.id])).status).toBe('committed')
    expect(store.query.markups().some((markup) => markup.id === outside.id)).toBe(false)
    store.undo()
    const named = store.viewOf([{ sheetId: SHEETS.a, documentId: 'vol-1', pageId: 'page-1' }])
    expect(named.pages.map((page) => page.id)).toEqual(['page-2', 'page-1'])
    expect(new Set(named.records.markups.map((markup) => markup.pageId))).toEqual(
      new Set(['page-1']),
    )
    expect(validatePdfDocument(named)).toEqual([])
    store.setScroll({ revisions: ['9'] })
    const empty = store.viewOf([])
    expect(empty.pages.map((page) => page.id)).toEqual([PROJECT_EMPTY_PAGE_ID])
    expect(validatePdfDocument(empty)).toEqual([])
  })

  it('takes a stand-in size until the sheet file’s is read', async () => {
    const fixture = await projectFixture()
    const known = fixture.pageInfo.get(sha(3))!
    fixture.pageInfo.delete(sha(3))
    const store = fixture.open({
      pageInfo: {
        pageInfo: (id) => fixture.pageInfo.get(id) ?? null,
        async readPageInfo(id) {
          fixture.pageInfo.set(id, known)
          return known
        },
      },
    })
    const page = store.viewOf().pages[2]
    expect([page.widthMm, page.heightMm]).toEqual([914.4, 609.6])
    const version = store.version
    await store.readPageSizes()
    expect(store.version).toBeGreaterThan(version)
    expect(store.viewOf().pages[2].widthMm).toBe(known.widthMm)
  })

  it('sizes a page by its own page of its sheet file, not the file’s first', async () => {
    const fixture = await projectFixture()
    // M-301 is page 2 of a sheet file whose first page is smaller (B7 on a 42×30 in sheet file).
    const project: ProjectDocument = {
      ...fixture.project,
      sheets: fixture.project.sheets!.map((sheet) =>
        sheet.id === SHEETS.m
          ? {
              ...sheet,
              revisions: [
                {
                  documentId: sheetFileDocumentId(sha(3)),
                  pageId: sheetFilePageId(sha(3), 1),
                  sha256: sha(3),
                  issueId: 'issue-1',
                },
              ],
            }
          : sheet,
      ),
    }
    const sizes = [
      { widthMm: 914.4, heightMm: 609.6, rotation: 0 },
      { widthMm: 1066.8, heightMm: 762, rotation: 0 },
    ]
    const reader = {
      pageCount: 2,
      page: async (index: number) => sizes[index],
      pages: async () => sizes,
    } as unknown as PdfReader
    const content = { readerOf: (id: string) => (id === sha(3) ? reader : null) }
    const store = fixture.open({
      project: () => project,
      content,
      pageInfo: cachedSheetPageInfo(content),
    })
    const pageOf = () => store.viewOf().pages.find((page) => page.label === 'M-301')!
    await store.readPageSizes()
    expect([pageOf().widthMm, pageOf().heightMm]).toEqual([1066.8, 762])
  })

  it('keeps the query when only the pages change (a drawing opened, sizes read); an edit makes a new one', async () => {
    const fixture = await projectFixture()
    const known = fixture.pageInfo.get(sha(3))!
    fixture.pageInfo.delete(sha(3))
    const store = fixture.open({
      pageInfo: {
        pageInfo: (id) => fixture.pageInfo.get(id) ?? null,
        async readPageInfo(id) {
          fixture.pageInfo.set(id, known)
          return known
        },
      },
    })
    await store.ready
    await store.load([SHEETS.a, SHEETS.s, SHEETS.m])
    const query = store.query
    const rows = query.markups()
    expect(query.pages()[2].widthMm).toBe(914.4)
    const view = store.viewOf()
    let heard = 0
    store.subscribe(() => heard++)
    // A sheet file opened, then its size read: the pages draw again, the query stays.
    store.refreshPages()
    await store.readPageSizes()
    expect(heard).toBe(2)
    expect(store.viewOf()).not.toBe(view)
    expect(store.viewOf().pages[2].widthMm).toBe(known.widthMm)
    expect(store.query).toBe(query)
    expect(store.query.markups()).toEqual(rows)
    expect(store.query.markups()[0]).toBe(rows[0])
    // Its page rows read the size now.
    expect(store.query.pages()[2].widthMm).toBe(known.widthMm)
    expect(store.query.pageOf('M-301')?.heightMm).toBe(known.heightMm)
    // A record edit is a new query.
    expect(store.run(deleteMarkupsMutation([rows[0].id])).status).toBe('committed')
    expect(store.query).not.toBe(query)
    expect(store.query.markups().some((row) => row.id === rows[0].id)).toBe(false)
    // So is `refresh` (something outside the store's edits changed).
    const edited = store.query
    store.refresh()
    expect(store.query).not.toBe(edited)
  })

  it('keeps records on a page the register no longer names as left over (IO-5), readable', async () => {
    const fixture = await projectFixture()
    let project = fixture.project
    const store = fixture.open({ project: () => project })
    await store.load([SHEETS.a])
    const stored = ids(store.viewOf().records.markups.filter((m) => m.pageId === 'page-1'))
    expect(stored.length).toBeGreaterThan(0)
    const before = project
    project = structuredClone(project)
    // A-101's records lie on page-1, which the register no longer names: A-101 moves to vol-9.
    project.sheets![0].revisions = [
      { issueId: 'issue-1', documentId: 'vol-9', pageId: 'page-9', sha256: sha(9) },
    ]
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    expect(store.unreadable()).toEqual([])
    // Kept on their stored page, held as the sheet's earliest page version, flagged left over.
    expect(view.pageVersions?.map((page) => [page.id, page.supersededBy])).toEqual([
      ['page-1', 'page-9'],
    ])
    expect(ids(view.records.markups.filter((m) => m.pageId === 'page-1'))).toEqual(stored)
    const flags = revisionFlagsOf(view)
    for (const id of stored)
      expect(flags.get(id)).toEqual([
        { kind: 'stays', sheetId: SHEETS.a, reason: 'left-over', at: 'page-1' },
      ])
    // An edit elsewhere on the sheet writes them back untouched.
    expect(store.dirty().sheets).toEqual([])
    // A register naming page-1 again (an Undo elsewhere) picks them up as before.
    project = before
    const again = store.viewOf()
    expect(again.pageVersions ?? []).toEqual([])
    expect(revisionFlagsOf(again).size).toBe(0)
    expect(ids(again.records.markups.filter((m) => m.pageId === 'page-1'))).toEqual(stored)
  })

  it('follows a new project document: a sheet added to the register is a page', async () => {
    const fixture = await projectFixture()
    let project = fixture.project
    const store = fixture.open({ project: () => project })
    const before = store.viewOf()
    const query = store.query
    project = structuredClone(project)
    project.sheets!.push({
      id: 'sheet-e401',
      number: 'E-401',
      discipline: 'electrical',
      revisions: [{ issueId: 'issue-1', documentId: 'vol-3', pageId: 'page-4', sha256: sha(4) }],
    })
    const after = store.viewOf()
    expect(after).not.toBe(before)
    expect(after.pages.map((p) => p.label)).toEqual(['A-101', 'S-201', 'M-301', 'E-401'])
    expect(store.query).not.toBe(query)
    expect(store.query.pages().at(-1)?.ref.sheetId).toBe('sheet-e401')
  })

  it('shows records on an earlier revision as an earlier page version', async () => {
    const fixture = await projectFixture()
    const stored = fixture.storage.stored(PROJECT_ID, SHEETS.s)!
    const old = { ...(stored.markups[2] as PdfMarkup), id: 'on-old', pageId: 'page-2-old' }
    await fixture.storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: SHEETS.s,
          baseRevision: stored.revision,
          records: {
            pdfSchemaVersion: stored.pdfSchemaVersion,
            setupRevision: 0,
            markups: [...stored.markups, old],
            groups: [],
            calibrations: stored.calibrations,
          },
        },
      ],
    })
    const store = fixture.open()
    await store.load([SHEETS.s])
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    expect(view.pageVersions?.map((page) => [page.id, page.supersededBy])).toEqual([
      ['page-2-old', 'page-2'],
    ])
    expect(view.pages[1].previousVersionId).toBe('page-2-old')
    // Earlier versions are read-only, as a slip sheet's.
    const refused = store.run(deleteMarkupsMutation(['on-old']))
    expect(refused.status).toBe('rejected')
  })
})

describe('the project store: edits go to their sheets', () => {
  it('writes markups to the sheet of their page, one history step, subject and style stripped', async () => {
    const { store, slab, storage } = await opened()
    const view = store.viewOf()
    const [first] = measurementIds(view)
    const east = view.records.markups.find((m) => m.pageId === 'page-2' && 'typeId' in m)!
    const result = store.run(deleteMarkupsMutation([first, east.id]))
    expect(result.status).toBe('committed')
    expect(store.dirty()).toEqual({ sheets: [SHEETS.a, SHEETS.s], setup: false, register: false })
    const flush = await store.flush()
    expect([...flush.saved].sort()).toEqual([SHEETS.a, SHEETS.s].sort())
    const stored = storage.stored(PROJECT_ID, SHEETS.a)!
    expect(readSheetRecords(stored).ok).toBe(true)
    expect(stored.markups.some((markup) => (markup as PdfMarkup).id === first)).toBe(false)
    // Stored without subject and the condition's style.
    for (const markup of stored.markups as Record<string, unknown>[])
      if ('typeId' in markup) {
        expect(markup.subject).toBeUndefined()
        expect(markup.style).toBeUndefined()
        expect(markup.typeId).toBe(slab)
      }
    expect(store.dirty()).toEqual({ sheets: [], setup: false, register: false })
  })

  it('applyView diffs by page and refuses a stale view, page edits and unloaded sheets', async () => {
    const { store } = await opened([SHEETS.a])
    const before = store.viewOf()
    const after = clonePdfDocument(before)
    after.records.markups = after.records.markups.slice(1)
    expect(store.applyView(before, after).status).toBe('committed')
    expect(store.applyView(before, clonePdfDocument(before))).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.stale],
    })
    const now = store.viewOf()
    const relabel = clonePdfDocument(now)
    relabel.pages[0].label = 'X'
    expect(store.applyView(now, relabel)).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.pages],
    })
    const footer = clonePdfDocument(now)
    footer.records.headerFooters = [{ id: 'hf' } as never]
    expect(store.applyView(now, footer).status).toBe('rejected')
    // A markup put on S-201, which is not loaded.
    const onUnloaded = clonePdfDocument(now)
    onUnloaded.records.markups.push({ ...now.records.markups[0], id: 'new-one', pageId: 'page-2' })
    expect(store.applyView(now, onUnloaded)).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.notLoaded('S-201')],
    })
    expect(store.applyView(clonePdfDocument(now), now)).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.notAView],
    })
  })

  it('checkView says what a commit would refuse, without committing (SG-13)', async () => {
    const { store } = await opened([SHEETS.a])
    const now = store.viewOf()
    const edited = clonePdfDocument(now)
    edited.records.markups = edited.records.markups.slice(1)
    expect(store.checkView?.(now, edited)).toBeNull()
    const relabel = clonePdfDocument(now)
    relabel.pages[0].label = 'X'
    expect(store.checkView?.(now, relabel)).toBe(PROJECT_VIEW_MESSAGES.pages)
    const onUnloaded = clonePdfDocument(now)
    onUnloaded.records.markups.push({ ...now.records.markups[0], id: 'new-one', pageId: 'page-2' })
    expect(store.checkView?.(now, onUnloaded)).toBe(PROJECT_VIEW_MESSAGES.notLoaded('S-201'))
    expect(store.checkView?.(clonePdfDocument(now), now)).toBe(PROJECT_VIEW_MESSAGES.notAView)
    // Nothing was committed, and the candidate was not changed.
    expect(store.viewOf()).toBe(now)
    expect(onUnloaded.records.markups.at(-1)?.id).toBe('new-one')
  })

  it('names the unloaded sheets a command reaches and loads them (SG-16)', async () => {
    const { store } = await opened([SHEETS.a])
    const now = store.viewOf()
    const template = now.records.markups.find((markup) => markup.kind !== 'zone')!
    const onUnloaded = (candidate: PdfDocument) => {
      candidate.records.markups.push({ ...template, id: 'new-one', pageId: 'page-2' })
    }
    expect(store.run(onUnloaded).status).toBe('rejected')
    const reach = store.unloadedReach(onUnloaded)
    expect(reach.map((ref) => ref.sheetId)).toEqual([SHEETS.s])
    // Nothing was committed; a loaded sheet and a throwing command reach nothing.
    expect(store.viewOf()).toBe(now)
    expect(store.unloadedReach((candidate) => void candidate.records.markups.pop())).toEqual([])
    expect(
      store.unloadedReach(() => {
        throw new Error('no')
      }),
    ).toEqual([])
    await store.ensureLoaded(reach)
    expect(store.isLoaded(SHEETS.s)).toBe(true)
    expect(store.unloadedReach(onUnloaded)).toEqual([])
    expect(store.run(onUnloaded)).toMatchObject({ status: 'committed' })
    await store.ensureLoaded([])
  })

  it('reads every covered sheet’s records from the index without loading (SG-16)', async () => {
    const { store } = await opened([])
    const records = store.query.indexRecords({ pageIds: ['page-2'] })
    expect(records.length).toBeGreaterThan(0)
    expect(records.every((markup) => markup.pageId === 'page-2')).toBe(true)
    expect(store.isLoaded(SHEETS.s)).toBe(false)
    expect(store.query.coverage).toMatchObject({ complete: true, sheets: 2, covered: 2 })
  })

  it('answers its register from the loaded project, one object per project read (SG-14)', async () => {
    const { store } = await opened()
    const register = store.register?.()
    expect(register?.projectId).toBe(PROJECT_ID)
    expect(register?.sheets.map((sheet) => sheet.number)).toEqual(['A-101', 'S-201', 'M-301'])
    expect(store.register?.()).toBe(register)
  })

  it('writes setup changes to the project and resolves subject and style from the condition', async () => {
    const { store, slab } = await opened()
    const result = store.run(editMeasurementTypeMutation(slab, { subject: 'Slab on grade' }))
    expect(result.status).toBe('committed')
    const view = store.viewOf()
    const slabs = view.records.markups.filter((m) => 'typeId' in m && m.typeId === slab)
    expect(slabs.length).toBe(3)
    expect(slabs.every((markup) => markup.subject === 'Slab on grade')).toBe(true)
    // The condition edit wrote no sheet: subject and style are not stored.
    expect(store.dirty()).toEqual({ sheets: [], setup: true, register: false })
    const flushed = await store.flush()
    expect(flushed.setup).toBe('saved')
    const written = store.setupSource.writes.at(-1)!
    expect(written.setup.records.measurementTypes.find((t) => t.id === slab)?.subject).toBe(
      'Slab on grade',
    )
  })

  it('a no-change command is no change', async () => {
    const { store } = await opened()
    expect(store.run(() => {})).toEqual({ status: 'no-change' })
  })
})

describe('the project store: one history across sheets', () => {
  it('undoes and redoes a step spanning two sheets, and saves what it restores', async () => {
    const { store, single } = await opened()
    const view = store.viewOf()
    const onA = view.records.markups.find((m) => m.pageId === 'page-1' && 'typeId' in m)!
    const onS = view.records.markups.find((m) => m.pageId === 'page-2' && 'typeId' in m)!
    store.run(deleteMarkupsMutation([onA.id, onS.id]))
    await store.flush()
    expect(store.canUndo).toBe(true)
    expect(store.undo()).toBe(true)
    expect(ids(store.viewOf().records.markups)).toEqual(ids(single.records.markups))
    expect([...store.dirty().sheets].sort()).toEqual([SHEETS.a, SHEETS.s].sort())
    await store.flush()
    expect(store.redo()).toBe(true)
    expect(store.viewOf().records.markups.some((m) => m.id === onA.id || m.id === onS.id)).toBe(
      false,
    )
    expect(store.canRedo).toBe(false)
  })

  it('undo touches only the step’s sheets, not edits on other sheets since', async () => {
    const { store } = await opened()
    const view = store.viewOf()
    const onA = view.records.markups.find((m) => m.pageId === 'page-1' && 'typeId' in m)!
    const onS = view.records.markups.find((m) => m.pageId === 'page-2' && 'typeId' in m)!
    store.run(deleteMarkupsMutation([onA.id]))
    store.run(deleteMarkupsMutation([onS.id]))
    store.undo()
    store.undo()
    expect(store.viewOf().records.markups.some((m) => m.id === onA.id)).toBe(true)
    expect(store.viewOf().records.markups.some((m) => m.id === onS.id)).toBe(true)
  })

  it('a sheet in an undo step stays loaded; others are dropped beyond the kept count', async () => {
    const fixture = await projectFixture()
    const store = fixture.open({ keptSheets: 0 })
    await store.load([SHEETS.a])
    const onA = store.viewOf().records.markups.find((m) => 'typeId' in m)!
    store.run(deleteMarkupsMutation([onA.id]))
    await store.flush()
    await store.load([SHEETS.s])
    expect(store.isLoaded(SHEETS.s)).toBe(true)
    await store.load([SHEETS.m])
    // S-201 was dropped (kept 0, not pinned), A-101 is pinned by the undo step.
    expect(store.isLoaded(SHEETS.a)).toBe(true)
    expect(store.isLoaded(SHEETS.s)).toBe(false)
    expect(store.isLoaded(SHEETS.m)).toBe(true)
    expect(store.undo()).toBe(true)
    expect(store.viewOf().records.markups.some((m) => m.id === onA.id)).toBe(true)
  })
})

describe('the project store: saving and conflicts', () => {
  it('surfaces a conflict, never overwrites, and resolves either way', async () => {
    const fixture = await projectFixture()
    const mine = fixture.open()
    const theirs = fixture.open()
    await mine.load([SHEETS.a])
    await theirs.load([SHEETS.a])
    const first = (store: typeof mine) => store.viewOf().records.markups.find((m) => 'typeId' in m)!
    theirs.run(deleteMarkupsMutation([first(theirs).id]))
    await theirs.flush()
    const theirStored = fixture.storage.stored(PROJECT_ID, SHEETS.a)!
    const markup = mine.viewOf().records.markups.at(-1)!
    mine.run(deleteMarkupsMutation([markup.id]))
    const result = await mine.flush()
    expect(result.conflicts.map((c) => [c.sheetId, c.number])).toEqual([[SHEETS.a, 'A-101']])
    expect(mine.conflicts()).toHaveLength(1)
    // Not overwritten, and not retried until resolved.
    expect(fixture.storage.stored(PROJECT_ID, SHEETS.a)).toEqual(theirStored)
    expect((await mine.flush()).saved).toEqual([])
    // A Reviewer's copy would replace others' work: theirs is the only way out, and it stays till then.
    mine.setReviewer('reviewer only')
    expect(mine.conflicts()).toMatchObject([{ sheetId: SHEETS.a, cannotKeep: true }])
    await expect(mine.resolveConflict(SHEETS.a, 'mine')).rejects.toThrow('reviewer only')
    expect(mine.conflicts()).toHaveLength(1)
    mine.setReviewer(null)
    await mine.resolveConflict(SHEETS.a, 'mine')
    expect((await mine.flush()).saved).toEqual([SHEETS.a])
    expect(
      fixture.storage
        .stored(PROJECT_ID, SHEETS.a)!
        .markups.some((m) => (m as PdfMarkup).id === markup.id),
    ).toBe(false)
  })

  it('follows records another writer in this page stored (intake): no conflict on its next save', async () => {
    const fixture = await projectFixture()
    const mine = fixture.open()
    const writer = fixture.open()
    await mine.load([SHEETS.a])
    await writer.load([SHEETS.a])
    const gone = writer.viewOf().records.markups.find((m) => 'typeId' in m)!
    writer.run(deleteMarkupsMutation([gone.id]))
    await writer.flush()
    await mine.followStored([SHEETS.a])
    expect(ids(mine.viewOf().records.markups)).toEqual(ids(writer.viewOf().records.markups))
    expect(mine.dirty().sheets).toEqual([])
    const markup = mine.viewOf().records.markups.at(-1)!
    mine.run(deleteMarkupsMutation([markup.id]))
    const result = await mine.flush()
    expect(result.conflicts).toEqual([])
    expect(result.saved).toEqual([SHEETS.a])
    const stored = fixture.storage.stored(PROJECT_ID, SHEETS.a)!.markups as PdfMarkup[]
    expect(stored.some((m) => m.id === gone.id || m.id === markup.id)).toBe(false)
  })

  it('follows stored records over its own edit once that is saved (PW14)', async () => {
    const fixture = await projectFixture()
    const mine = fixture.open()
    const writer = fixture.open()
    await mine.load([SHEETS.a])
    mine.run(deleteMarkupsMutation([mine.viewOf().records.markups.at(-1)!.id]))
    expect((await mine.flush()).conflicts).toHaveLength(0)
    await writer.load([SHEETS.a])
    writer.run(deleteMarkupsMutation([writer.viewOf().records.markups.at(-1)!.id]))
    await writer.flush()
    await mine.followStored([SHEETS.a])
    expect(ids(mine.viewOf().records.markups)).toEqual(ids(writer.viewOf().records.markups))
    mine.run(deleteMarkupsMutation([mine.viewOf().records.markups.at(-1)!.id]))
    expect((await mine.flush()).conflicts).toHaveLength(0)
  })

  it('leaves a sheet with unsaved changes to the conflict when following stored records', async () => {
    const fixture = await projectFixture()
    const mine = fixture.open()
    const writer = fixture.open()
    await mine.load([SHEETS.a])
    await writer.load([SHEETS.a])
    writer.run(
      deleteMarkupsMutation([writer.viewOf().records.markups.find((m) => 'typeId' in m)!.id]),
    )
    await writer.flush()
    mine.run(deleteMarkupsMutation([mine.viewOf().records.markups.at(-1)!.id]))
    const held = ids(mine.viewOf().records.markups)
    await mine.followStored([SHEETS.a])
    expect(ids(mine.viewOf().records.markups)).toEqual(held)
    expect((await mine.flush()).conflicts).toHaveLength(1)
  })

  it('takes the stored records when asked', async () => {
    const fixture = await projectFixture()
    const mine = fixture.open()
    const theirs = fixture.open()
    await mine.load([SHEETS.a])
    await theirs.load([SHEETS.a])
    const gone = theirs.viewOf().records.markups.find((m) => 'typeId' in m)!
    theirs.run(deleteMarkupsMutation([gone.id]))
    await theirs.flush()
    mine.run(deleteMarkupsMutation([mine.viewOf().records.markups.at(-1)!.id]))
    await mine.flush()
    const held = mine.viewOf()
    await mine.resolveConflict(SHEETS.a, 'theirs')
    expect(mine.conflicts()).toEqual([])
    expect(ids(mine.viewOf().records.markups)).toEqual(ids(theirs.viewOf().records.markups))
    expect(mine.dirty().sheets).toEqual([])
    // A view from before cannot write "mine" back.
    expect(mine.applyView(held, clonePdfDocument(held)).status).toBe('rejected')
  })

  it('runs one flush at a time: a second waits and writes what the first did not', async () => {
    const { store, storage } = await opened([SHEETS.a])
    const [first, second, third] = store.viewOf().records.markups
    store.run(deleteMarkupsMutation([first.id]))
    const one = store.flush()
    store.run(deleteMarkupsMutation([second.id]))
    const two = store.flush()
    expect((await one).saved).toEqual([SHEETS.a])
    expect((await two).conflicts).toEqual([])
    store.run(deleteMarkupsMutation([third.id]))
    await Promise.all([store.flush(), store.flush()])
    const stored = storage.stored(PROJECT_ID, SHEETS.a)!.markups as PdfMarkup[]
    expect(stored.map((markup) => markup.id)).toEqual([])
    expect(store.dirty().sheets).toEqual([])
  })

  it('reports a storage failure and keeps the sheets dirty', async () => {
    const { store, storage } = await opened([SHEETS.a])
    store.run(deleteMarkupsMutation([store.viewOf().records.markups[0].id]))
    storage.fail('Quota exceeded')
    const result = await store.flush()
    expect(result.error).toBe('Quota exceeded')
    expect(store.dirty().sheets).toEqual([SHEETS.a])
    storage.fail(null)
    expect((await store.flush()).saved).toEqual([SHEETS.a])
  })

  it('writes the setup before the sheets; a setup conflict holds the sheets until resolved', async () => {
    const { store, slab, storage } = await opened()
    store.setupSource.answer('conflict')
    store.run(editMeasurementTypeMutation(slab, { subject: 'Other' }))
    store.run(deleteMarkupsMutation([store.viewOf().records.markups[0].id]))
    const result = await store.flush()
    expect(result.setup).toBe('conflict')
    expect(result.saved).toEqual([])
    expect(store.setupConflict).toBe(true)
    expect(storage.calls.saves).toBe(1)
    // Mine: written over the project's on the next flush, then the sheets.
    store.setupSource.answer('saved')
    store.resolveSetupConflict('mine')
    const again = await store.flush()
    expect(again.setup).toBe('saved')
    expect(again.saved).toEqual([SHEETS.a])
  })

  it('takes the project’s setup on a setup conflict when asked', async () => {
    const { store, slab } = await opened()
    store.setupSource.answer('conflict')
    store.run(editMeasurementTypeMutation(slab, { subject: 'Mine' }))
    await store.flush()
    store.resolveSetupConflict('theirs')
    expect(store.setupConflict).toBe(false)
    expect(store.dirty().setup).toBe(false)
    const subjects = store
      .viewOf()
      .records.markups.filter((m) => 'typeId' in m && m.typeId === slab)
    expect(subjects.every((m) => m.subject !== 'Mine')).toBe(true)
  })

  it('never lowers the setup revision it writes', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.load([SHEETS.a, SHEETS.s, SHEETS.m])
    store.cascades.deleteField('phases')
    await store.flush()
    expect(store.setupSource.writes.at(-1)!.setupRevision).toBe(1)
    store.undo()
    await store.flush()
    expect(store.setupSource.writes.at(-1)!.setupRevision).toBe(1)
    store.cascades.deleteField('phases')
    await store.flush()
    expect(store.setupSource.writes.at(-1)!.setupRevision).toBe(2)
  })

  it('refuses an edit of a sheet dropped from memory since its view was made', async () => {
    const fixture = await projectFixture()
    const store = fixture.open({ keptSheets: 0 })
    await store.load([SHEETS.a])
    const view = store.viewOf([{ sheetId: SHEETS.a, documentId: 'vol-1', pageId: 'page-1' }])
    await store.load([SHEETS.s])
    expect(store.isLoaded(SHEETS.a)).toBe(false)
    const after = clonePdfDocument(view)
    after.records.markups = after.records.markups.slice(1)
    expect(store.applyView(view, after)).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.stale],
    })
  })

  it('a storage that could not be read at open makes every answer partial', async () => {
    const fixture = await projectFixture()
    fixture.storage.fail('Unavailable')
    const store = fixture.open()
    await store.ready
    fixture.storage.fail(null)
    expect(store.query.coverage).toMatchObject({ complete: false, uncovered: 3 })
    await store.load([SHEETS.a, SHEETS.s, SHEETS.m])
    expect(store.query.coverage).toMatchObject({ complete: true, uncovered: 0 })
  })

  it('writes a summary with every sheet it saves', async () => {
    const { store, storage } = await opened([SHEETS.m])
    // A markup on M-301, which had no records: a new sheet in storage.
    const view = store.viewOf()
    const markup = { ...view.records.markups[0] }
    const after = clonePdfDocument(view)
    after.records.markups.push({ ...markup, id: 'new-on-m', pageId: 'page-3' } as PdfMarkup)
    expect(store.applyView(view, after).status).toBe('rejected')
    // (A-101's markup cannot be copied while A-101 is not loaded: load it, then copy.)
    await store.load([SHEETS.a])
    const loaded = store.viewOf()
    const copy = clonePdfDocument(loaded)
    copy.records.markups.push({
      ...copy.records.markups[0],
      id: 'new-on-m',
      pageId: 'page-3',
      groupId: undefined,
    } as PdfMarkup)
    expect(store.applyView(loaded, copy).status).toBe('committed')
    await store.flush()
    const summaries = await storage.summaries(PROJECT_ID)
    const m = summaries.find((summary) => summary.sheetId === SHEETS.m)!
    expect(
      (m.data as { records: { markups: { id: string }[] } }).records.markups.map((row) => row.id),
    ).toEqual(['new-on-m'])
  })
})

describe('the project store: the Zones layer', () => {
  const zonesLayer = (store: { viewOf(): PdfDocument }) =>
    store.viewOf().layers.find((layer) => layer.id === 'zones')

  it('turns the layer off and on as one undo step each, with sheets not loaded', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.load([SHEETS.a])
    expect(store.run(setZonesLayerVisibleMutation(false)).status).toBe('committed')
    expect(zonesLayer(store)?.visible).toBe(false)
    // A sheet loading later reads the one layer of the project's setup.
    await store.load([SHEETS.s])
    expect(zonesLayer(store)?.visible).toBe(false)
    expect(store.run(setZonesLayerVisibleMutation(true)).status).toBe('committed')
    expect(zonesLayer(store)?.visible).toBe(true)
    store.undo()
    expect(zonesLayer(store)?.visible).toBe(false)
    await store.flush()
    expect(store.query.zones().length).toBeGreaterThan(0)
  })
})

describe('the project store: lazy cascades on load', () => {
  it('applies a layer delete and dropped references to a sheet loaded later, before it is validated', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.load([SHEETS.a])
    // Delete the hidden layer while S-201 is not loaded (S-201 has nothing on it; A-101 does).
    expect(store.run(deleteLayersMutation(['hidden-layer'])).status).toBe('committed')
    expect(store.viewOf().records.markups.some((m) => m.layerId === 'hidden-layer')).toBe(false)
    // Another tab that still has the layer on a sheet it loads: the reader's fallback.
    const stored = fixture.storage.stored(PROJECT_ID, SHEETS.s)!
    const markups = structuredClone(stored.markups) as PdfMarkup[]
    markups[1].layerId = 'hidden-layer'
    markups[1].statusId = 'gone-status'
    ;(markups[1] as { fields?: Record<string, string> }).fields = { gone: 'X' }
    await fixture.storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: SHEETS.s,
          baseRevision: stored.revision,
          records: { ...stored, markups } as never,
        },
      ].map(({ records, ...rest }) => ({
        ...rest,
        records: {
          pdfSchemaVersion: PDF_SCHEMA_VERSION,
          setupRevision: 0,
          markups: (records as { markups: unknown[] }).markups,
          groups: [],
          calibrations: stored.calibrations,
        },
      })),
    })
    await store.load([SHEETS.s])
    expect(store.unreadable()).toEqual([])
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    const settled = view.records.markups.find((m) => m.id === markups[1].id)!
    expect(settled.layerId).toBe('markups')
    expect(settled.statusId).toBe('none')
    expect((settled as { fields?: unknown }).fields).toBeUndefined()
  })

  it('a deleted condition’s measurements fall back to their kind’s, a deleted field’s zones go', async () => {
    const { setup, single, slab } = await projectFixture()
    const next = structuredClone(setup)
    next.records.measurementTypes = next.records.measurementTypes.filter((t) => t.id !== slab)
    next.records.fields = []
    const content = {
      setupRevision: 0,
      markups: single.records.markups.map(stripSheetMarkup),
      groups: [],
      calibrations: single.records.calibrations,
    }
    const settled = settleSheetRecords(next, content)
    expect(settled.markups.some((m) => m.kind === 'zone')).toBe(false)
    expect(settled.markups.filter((m) => 'typeId' in m).every((m) => m.typeId !== slab)).toBe(true)
    expect(settleSheetRecords(next, content)).toBe(settled)
  })

  it('says a sheet could not be read, not to try again, and keeps the other refusals', async () => {
    const fixture = await projectFixture()
    const stored = fixture.storage.stored(PROJECT_ID, SHEETS.a)!
    await fixture.storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: SHEETS.a,
          baseRevision: stored.revision,
          records: {
            pdfSchemaVersion: PDF_SCHEMA_VERSION,
            setupRevision: stored.setupRevision,
            // Stamped current, so no step runs: the sheet fails when it is checked (`adopt`).
            markups: [...stored.markups, linkWithoutFillOpacity()],
            groups: stored.groups,
            calibrations: stored.calibrations,
          },
        },
      ],
    })
    const store = fixture.open()
    await store.load([SHEETS.a, SHEETS.s])
    expect(store.unreadable().map((sheet) => sheet.sheetId)).toEqual([SHEETS.a])
    const view = store.viewOf()
    const onPage = (pageId: string) => {
      const next = clonePdfDocument(view)
      next.records.markups.push({ ...view.records.markups[0], id: 'new-one', pageId })
      return next
    }
    const unreadableSheet = onPage('page-1')
    expect(store.applyView(view, unreadableSheet)).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.sheetUnreadable('A-101')],
    })
    expect(store.checkView?.(view, unreadableSheet)).toBe(
      PROJECT_VIEW_MESSAGES.sheetUnreadable('A-101'),
    )
    // M-301 was never asked for: it is still only not loaded.
    expect(store.applyView(view, onPage('page-3'))).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.notLoaded('M-301')],
    })
  })

  it('marks a sheet it cannot read unreadable and keeps it out of the view', async () => {
    const fixture = await projectFixture()
    const stored = fixture.storage.stored(PROJECT_ID, SHEETS.a)!
    await fixture.storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: SHEETS.a,
          baseRevision: stored.revision,
          records: {
            pdfSchemaVersion: PDF_SCHEMA_VERSION + 1,
            setupRevision: 0,
            markups: [],
            groups: [],
            calibrations: [],
          },
        },
      ],
    })
    const store = fixture.open()
    await store.load([SHEETS.a, SHEETS.s])
    expect(store.unreadable().map((sheet) => sheet.sheetId)).toEqual([SHEETS.a])
    expect(store.isLoaded(SHEETS.a)).toBe(false)
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    expect(new Set(view.records.markups.map((m) => m.pageId))).toEqual(new Set(['page-2']))
    expect(store.dirty().sheets).toEqual([])
    // Its stored records are never written over.
    const kept = fixture.storage.stored(PROJECT_ID, SHEETS.a)
    store.run(deleteMarkupsMutation([view.records.markups[0].id]))
    await store.flush()
    expect(fixture.storage.stored(PROJECT_ID, SHEETS.a)).toEqual(kept)
  })
})

describe('the project store: content, references, revisions, capabilities', () => {
  it('gives a sheet file’s reader, page 0, keyed by its SHA-256', async () => {
    const { store, readers } = await opened()
    expect(
      store.contentOf({ sheetId: SHEETS.s, documentId: 'vol-1', pageId: 'page-2-old' }),
    ).toEqual({
      reader: readers.get(sha(2)),
      sourceIndex: 0,
      fileKey: sha(2),
    })
    expect(store.contentOf({ documentId: 'vol-1', pageId: 'page-2-old' })?.fileKey).toBe(sha(20))
    expect(store.contentOf({ documentId: 'nope', pageId: 'page-1' })).toBeNull()
  })

  it('gives the content of a view’s page named by the view’s document id (a page view’s slot)', async () => {
    const { store } = await opened()
    const documentId = store.viewOf().documentId
    expect(store.contentOf({ documentId, pageId: 'page-2' })?.fileKey).toBe(sha(2))
    // An earlier revision's page stays that revision.
    expect(store.contentOf({ documentId, pageId: 'page-2-old' })?.fileKey).toBe(sha(20))
    expect(store.contentOf({ documentId, pageId: 'gone' })).toBeNull()
  })

  it('opens a sheet file that is not open yet through the resolver', async () => {
    const fixture = await projectFixture()
    const reader = fixture.readers.get(sha(1))!
    const store = fixture.open({ content: { readerOf: () => null, load: async () => reader } })
    const ref = { sheetId: SHEETS.a, documentId: 'vol-1', pageId: 'page-1' }
    expect(store.contentOf(ref)).toBeNull()
    expect(await store.openContent(ref)).toEqual({ reader, sourceIndex: 0, fileKey: sha(1) })
  })

  it('gives a page’s sheet file from the storage, keyed by its SHA-256 (SG-2)', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await fixture.storage.putSheetFile(PROJECT_ID, sha(2), new Blob([new Uint8Array([1, 2, 3])]))
    const file = store.pageFileOf({ documentId: store.viewOf().documentId, pageId: 'page-2' })
    expect(file).toMatchObject({ assetId: sha(2), sourceIndex: 0 })
    expect(await file!.bytes()).toEqual(new Uint8Array([1, 2, 3]))
    // A sheet file the storage does not hold, and a page the store does not have.
    const missing = store.pageFileOf({ sheetId: SHEETS.a, documentId: 'vol-1', pageId: 'page-1' })
    expect(await missing!.bytes()).toBeNull()
    expect(store.pageFileOf({ documentId: 'nope', pageId: 'page-1' })).toBeNull()
  })

  it('tells content listeners when a sheet file opens or the pages draw again (SG-2)', async () => {
    const fixture = await projectFixture()
    const reader = fixture.readers.get(sha(1))!
    let open = false
    const store = fixture.open({
      content: {
        readerOf: () => (open ? reader : null),
        load: async () => {
          open = true
          return reader
        },
      },
    })
    let told = 0
    const stop = store.onContent(() => told++)
    const ref = { sheetId: SHEETS.a, documentId: 'vol-1', pageId: 'page-1' }
    await store.openContent(ref)
    expect(told).toBe(1)
    // Open already: nothing arrived.
    await store.openContent(ref)
    expect(told).toBe(1)
    store.refreshPages()
    expect(told).toBe(2)
    stop()
    store.refreshPages()
    expect(told).toBe(2)
  })

  it('keeps the view when a sheet file opening changes nothing in it', async () => {
    const { store } = await opened()
    const view = store.viewOf()
    store.refreshPages()
    expect(store.viewOf()).toBe(view)
    // A second opening: the kept view is kept again.
    store.refreshPages()
    expect(store.viewOf()).toBe(view)
  })

  it('makes the view again when a sheet file opens and a size differs, or after an edit', async () => {
    const fixture = await opened()
    const { store, pageInfo } = fixture
    const view = store.viewOf()
    pageInfo.set(sha(3), { ...pageInfo.get(sha(3))!, widthMm: 999 })
    store.refreshPages()
    const resized = store.viewOf()
    expect(resized).not.toBe(view)
    expect(resized.pages[2].widthMm).toBe(999)
    // Opened, then edited before the next view: the records are not the kept view's.
    store.refreshPages()
    expect(store.run(deleteMarkupsMutation([resized.records.markups[0].id])).status).toBe(
      'committed',
    )
    expect(store.viewOf()).not.toBe(resized)
    expect(store.viewOf().records.markups.length).toBe(resized.records.markups.length - 1)
  })

  it('resolves references through the register and gives its own', async () => {
    const { store } = await opened()
    expect(store.refOf('page-2')).toEqual({
      sheetId: SHEETS.s,
      documentId: 'vol-2',
      pageId: 'page-2',
    })
    expect(store.refOf('gone')).toBeNull()
    expect(store.resolve({ sheetId: SHEETS.s, documentId: 'vol-1', pageId: 'page-2-old' })).toEqual(
      {
        ref: { sheetId: SHEETS.s, documentId: 'vol-2', pageId: 'page-2' },
        documentId: 'vol-2',
        pageId: 'page-2',
        current: true,
        currentPageId: 'page-2',
      },
    )
    expect(store.resolve({ documentId: 'vol-1', pageId: 'page-2-old' })).toMatchObject({
      pageId: 'page-2-old',
      current: false,
      currentPageId: 'page-2',
    })
    const revisions = store.revisionsOf({ documentId: 'vol-2', pageId: 'page-2' })
    expect(revisions.map((r) => [r.pageId, r.current, r.label])).toEqual([
      ['page-2-old', false, 'S-201 #1'],
      ['page-2', true, 'S-201 Rev 1'],
    ])
    expect(revisions[1].issue?.name).toBe('Bulletin 1')
  })

  it('reports file-only features unavailable and remaps the outline to a sheet tree', async () => {
    const { store } = await opened()
    expect(store.capabilities).toMatchObject({
      mode: 'project',
      insertPages: false,
      deletePages: false,
      reorderPages: false,
      slipSheet: false,
      forms: false,
      outline: false,
      optionalContent: false,
      headerFooters: false,
      snapshotSourceBytes: true,
      sheets: true,
    })
    expect(PROJECT_VIEW_MESSAGES.pages).toBe(
      sheetStoreUnavailableMessage('Changing pages', 'project'),
    )
    expect(store.sheetTree().map((node) => [node.label, node.sheets.map((s) => s.number)])).toEqual(
      [
        ['Architectural', ['A-101']],
        ['Structural', ['S-201']],
        ['Mechanical', ['M-301']],
      ],
    )
  })

  it('the view matches a PdfHistory run of the same command on the single document', async () => {
    const { store, single } = await opened()
    const history = new PdfHistory(single)
    const doomed = store.viewOf().records.markups.find((m) => 'typeId' in m)!.id
    runPdfCommand(history, deleteMarkupsMutation([doomed]))
    store.run(deleteMarkupsMutation([doomed]))
    expect(store.viewOf().records.markups).toEqual(history.currentDocument.records.markups)
    expect(projectViewMeta(store.viewOf())?.sheets.size).toBe(3)
  })
})

describe('the project store: about (the Inspector’s Document section)', () => {
  it('names the project, its sheets (shown of all under a filter) and the storage', async () => {
    const { store } = await opened()
    expect(store.about?.()).toEqual([
      { title: 'Project', label: 'Project name', value: 'Fig Street' },
      { title: 'Sheets', label: 'Sheet count', value: '3' },
      expect.objectContaining({ title: 'Stored', label: 'Storage' }),
    ])
    store.setScroll({ disciplines: ['mechanical'] })
    expect(store.about?.()[1].value).toBe('3 (1 shown)')
  })
})

describe('the project store: a scroll filter per view (sheet-tabs.md, STB-1)', () => {
  const structural = { disciplines: ['structural' as const] }
  const architectural = { disciplines: ['architectural' as const] }
  const pageIds = (document: PdfDocument) => document.pages.map((page) => page.id)

  it('serves two filters at once over one store; absent, the default `setScroll` set', async () => {
    const { store } = await opened()
    expect(pageIds(store.viewOf(undefined, structural))).toEqual(['page-2'])
    expect(pageIds(store.viewOf(undefined, architectural))).toEqual(['page-1'])
    expect(store.scroll(structural).map((ref) => ref.sheetId)).toEqual([SHEETS.s])
    expect(store.scroll(architectural).map((ref) => ref.sheetId)).toEqual([SHEETS.a])
    // Nothing passed: the default (every sheet until set).
    expect(pageIds(store.viewOf())).toEqual(['page-1', 'page-2', 'page-3'])
    store.setScroll({ disciplines: ['mechanical'] })
    expect(pageIds(store.viewOf())).toEqual(['page-3'])
    expect(pageIds(store.viewOf(undefined, structural))).toEqual(['page-2'])
    expect(store.about?.(structural)[1].value).toBe('3 (1 shown)')
    expect(store.about?.({})[1].value).toBe('3')
  })

  it('a new default scroll drops no cache: views and queries kept, listeners told', async () => {
    const { store } = await opened()
    const query = store.query
    const kept = store.viewOf(undefined, structural)
    const all = store.viewOf()
    const heard = vi.fn()
    const off = store.subscribe(heard)
    const before = store.version
    store.setScroll(architectural)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(store.version).toBe(before + 1)
    expect(store.query).toBe(query)
    expect(store.viewOf(undefined, structural)).toBe(kept)
    expect(pageIds(store.viewOf())).toEqual(['page-1'])
    // Back to every sheet: the view made for it before is still the one.
    store.setScroll({})
    expect(store.viewOf()).toBe(all)
    // The same default again: nothing to tell.
    store.setScroll({})
    expect(heard).toHaveBeenCalledTimes(2)
    off()
  })

  it('caches views per filter and per document id', async () => {
    const { store } = await opened()
    const first = store.viewOf(undefined, structural)
    expect(store.viewOf(undefined, { ...structural })).toBe(first)
    expect(store.viewOf(undefined, architectural)).not.toBe(first)
    const other = store.viewOf(undefined, structural, 'sheets.tab-2')
    expect(other).not.toBe(first)
    expect(other.documentId).toBe('sheets.tab-2')
    expect(store.viewOf(undefined, structural, 'sheets.tab-2')).toBe(other)
    // A page named by the other view's id resolves as by the store's own.
    expect(store.resolve({ documentId: 'sheets.tab-2', pageId: 'page-2' })?.pageId).toBe('page-2')
  })

  it('an edit through one view is seen in the other, and answers with a view of its filter', async () => {
    const { store } = await opened()
    const left = store.viewOf(undefined, { sheetIds: [SHEETS.a, SHEETS.s] })
    const right = store.viewOf(undefined, structural, 'sheets.tab-2')
    const target = right.records.markups.find(
      (markup) => markup.pageId === 'page-2' && !markup.locked,
    )!
    expect(left.records.markups.some((markup) => markup.id === target.id)).toBe(true)
    const candidate = clonePdfDocument(right)
    candidate.records.markups = candidate.records.markups.filter((m) => m.id !== target.id)
    const result = store.applyView(right, candidate)
    expect(result.status).toBe('committed')
    if (result.status === 'committed') {
      expect(pageIds(result.document)).toEqual(['page-2'])
      expect(result.document.documentId).toBe('sheets.tab-2')
    }
    const leftNow = store.viewOf(undefined, { sheetIds: [SHEETS.a, SHEETS.s] })
    expect(leftNow.records.markups.some((markup) => markup.id === target.id)).toBe(false)
    // `run` with a view's filter answers with that view.
    store.undo()
    const ran = store.run(deleteMarkupsMutation([target.id]), {
      scroll: structural,
      viewDocumentId: 'sheets.tab-2',
    })
    expect(ran).toEqual({ status: 'committed', document: expect.anything() })
    if (ran.status === 'committed') expect(pageIds(ran.document)).toEqual(['page-2'])
  })

  it('a scoped store defaults every call to its tab’s filter and id', async () => {
    const { store } = await opened()
    let scroll: ProjectScrollFilter = structural
    const scoped = scopedProjectStore(store, { scroll: () => scroll, documentId: 'sheets.t' })
    expect(pageIds(scoped.viewOf())).toEqual(['page-2'])
    expect(scoped.viewOf().documentId).toBe('sheets.t')
    expect(scoped.scroll().map((ref) => ref.sheetId)).toEqual([SHEETS.s])
    expect(scoped.about?.()[1].value).toBe('3 (1 shown)')
    scroll = architectural
    expect(pageIds(scoped.viewOf())).toEqual(['page-1'])
    // The rest is the store's own.
    expect(scoped.version).toBe(store.version)
    expect(scoped.query).toBe(store.query)
    expect(pageIds(store.viewOf())).toEqual(['page-1', 'page-2', 'page-3'])
    expect(scoped.tab).toBe(store.tab)
  })

  it('a scoped store works out a command’s unloaded sheets on its tab’s view, as `run` does', async () => {
    const { store } = await opened()
    const seen: { pages: string[]; documentId: string }[] = []
    const look = (candidate: PdfDocument) =>
      void seen.push({ pages: pageIds(candidate), documentId: candidate.documentId })
    const scoped = scopedProjectStore(store, { scroll: () => structural, documentId: 'sheets.t' })
    expect(scoped.unloadedReach(look)).toEqual([])
    store.unloadedReach(look)
    // (`run`'s view: the tab's scroll first, then the other loaded sheets.)
    expect(seen).toEqual([
      { pages: ['page-2', 'page-1', 'page-3'], documentId: 'sheets.t' },
      { pages: ['page-1', 'page-2', 'page-3'], documentId: store.viewOf().documentId },
    ])
  })

  it('a further Sheets tab’s scoped store renames nothing (STB6)', async () => {
    const { store } = await opened()
    const renaming = { ...store, tab: { ownFile: false, rename: () => null } }
    const further = scopedProjectStore(renaming, {
      scroll: () => structural,
      documentId: 'sheets.t~k',
      renames: false,
    })
    expect(further.tab.rename).toBeNull()
    expect(further.tab.ownFile).toBe(false)
    expect(
      scopedProjectStore(renaming, { scroll: () => structural, documentId: 'sheets.t' }).tab,
    ).toBe(renaming.tab)
  })
})

describe('the project store: spec sections (SH5)', () => {
  const sectionOf = (view: PdfDocument) =>
    view.pages
      .filter((page) => page.label.startsWith('092900'))
      .map((page) => [page.id, page.label])

  it('shows every page of a section once its file is read, each drawn from its own page', async () => {
    const fixture = await specSectionFixture()
    const store = fixture.open()
    await store.ready
    // Its page count is not known yet: the first page.
    expect(sectionOf(store.viewOf())).toEqual([[SPEC.pageIds[0], '092900']])
    await store.readPageSizes()
    expect(sectionOf(store.viewOf())).toEqual([
      [SPEC.pageIds[0], '092900'],
      [SPEC.pageIds[1], '092900 (2)'],
      [SPEC.pageIds[2], '092900 (3)'],
    ])
    expect(validatePdfDocument(store.viewOf())).toEqual([])
    const second = { documentId: PROJECT_ID, pageId: SPEC.pageIds[1]! }
    expect(store.contentOf(second)?.sourceIndex).toBe(1)
    expect((await store.openContent(second))?.sourceIndex).toBe(1)
    expect(store.resolve(second)).toMatchObject({ pageId: SPEC.pageIds[1], current: true })
    const ref = store.refOf(SPEC.pageIds[2]!)
    expect(ref).toEqual({
      sheetId: SHEETS.m,
      documentId: sheetFileDocumentId(SPEC.sha),
      pageId: SPEC.pageIds[2],
    })
    // Following the sheet keeps the page of the section.
    expect(store.resolve(ref!)?.pageId).toBe(SPEC.pageIds[2])
    expect(store.contentOf(ref!)?.sourceIndex).toBe(2)
  })

  it("makes the query again when a section's page count becomes known (sizes alone keep it)", async () => {
    const fixture = await specSectionFixture()
    const store = fixture.open()
    await store.ready
    const before = store.query
    const specPages = () =>
      store.query.pages().filter((page) => SPEC.pageIds.includes(page.ref.pageId)).length
    expect(specPages()).toBe(1)
    await store.readPageSizes()
    expect(store.query).not.toBe(before)
    expect(specPages()).toBe(3)
    const counted = store.query
    store.refreshPages()
    expect(store.query).toBe(counted)
  })

  it('keeps a markup on page 2 of a section on its page, before the page count is known', async () => {
    const fixture = await specSectionFixture()
    const store = fixture.open()
    await store.ready
    await store.readPageSizes()
    await store.load([SHEETS.a, SHEETS.m])
    const before = store.viewOf()
    const after = clonePdfDocument(before)
    after.records.markups.push({
      ...before.records.markups[0]!,
      id: 'on-spec-2',
      pageId: SPEC.pageIds[1]!,
    })
    expect(store.applyView(before, after).status).toBe('committed')
    expect((await store.flush()).saved).toContain(SHEETS.m)
    const stored = await fixture.storage.getRecords(PROJECT_ID, [SHEETS.m])
    const markups = (stored.get(SHEETS.m)?.markups ?? []) as { id: string; pageId: string }[]
    expect(markups.map((markup) => [markup.id, markup.pageId])).toEqual([
      ['on-spec-2', SPEC.pageIds[1]],
    ])

    // Another tab, the section's file not open: the page the markup lies on is shown.
    fixture.opened.clear()
    const other = fixture.open()
    await other.ready
    await other.load([SHEETS.m])
    expect(other.unreadable()).toEqual([])
    const view = other.viewOf()
    expect(sectionOf(view)).toEqual([
      [SPEC.pageIds[0], '092900'],
      [SPEC.pageIds[1], '092900 (2)'],
    ])
    expect(view.records.markups.find((markup) => markup.id === 'on-spec-2')?.pageId).toBe(
      SPEC.pageIds[1],
    )
    expect(validatePdfDocument(view)).toEqual([])
  })
})

describe('the project store: register steps (IO-5)', () => {
  /** A store whose project document is saved through the register source (another writer: `set`). */
  async function registerFixture(load: readonly string[] = [SHEETS.s]) {
    const fixture = await projectFixture()
    let project = fixture.project
    const saves: ProjectDocument[] = []
    const store = fixture.open({
      project: () => project,
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next) {
          saves.push(next)
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    await store.load(load)
    return {
      ...fixture,
      store,
      saves,
      project: () => project,
      /** Another writer saved the project. */
      set(next: ProjectDocument) {
        project = next
      },
    }
  }
  /** Delete of Bulletin 1: S-201's revision of it goes, its records onto the revision before. */
  const deleteBulletin = (register: ProjectRegisterState): ProjectRegisterState => ({
    sheets: register.sheets.map((sheet) =>
      sheet.id === SHEETS.s
        ? { ...sheet, revisions: sheet.revisions.filter((r) => r.issueId !== 'bulletin-1') }
        : sheet,
    ),
    issues: register.issues.filter((issue) => issue.id !== 'bulletin-1'),
  })
  const onOld = <T extends { pageId: string }>(record: T): T =>
    record.pageId === 'page-2' ? { ...record, pageId: 'page-2-old' } : record
  const moveDown = (_sheetId: string, content: ProjectSheetContent): ProjectSheetContent => ({
    ...content,
    markups: content.markups.map(onOld),
    groups: content.groups.map(onOld),
    calibrations: content.calibrations.map(onOld),
  })
  const pagesOf = (content: ProjectSheetContent | undefined) => [
    ...new Set(content?.markups.map((markup) => markup.pageId)),
  ]
  const storedPages = async (storage: ProjectFixture['storage'], sheetId: string) =>
    pagesOf((await storage.getRecords(PROJECT_ID, [sheetId])).get(sheetId) as never)

  it('commits the register and the records it moves as one step; saves, undoes and redoes it', async () => {
    const { store, saves, storage, project } = await registerFixture()
    const told: RegisterStepChange[] = []
    store.onRegisterStep((change) => told.push(change))
    const base = store.registerState()
    const result = await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(base),
      base,
      sheets: [SHEETS.s],
      records: moveDown,
    })
    expect(result).toEqual({ status: 'committed', sheetIds: [SHEETS.s] })
    // The pages read the history's register at once: S-201's current page is the one before.
    expect(store.viewOf().pages.map((page) => page.id)).toEqual(['page-1', 'page-2-old', 'page-3'])
    expect(store.query.markups().some((markup) => markup.pageId === 'page-2')).toBe(false)
    expect(store.dirty()).toEqual({ sheets: [SHEETS.s], setup: false, register: true })
    expect(told).toEqual([
      { kind: 'commit', sheetIds: [SHEETS.s], before: base, after: store.registerState() },
    ])

    // Saved: the sheet's records, then the project document (compare-and-swap).
    const flushed = await store.flush()
    expect(flushed.register).toBe('saved')
    expect(flushed.saved).toEqual([SHEETS.s])
    expect(saves).toHaveLength(1)
    expect(project().issues?.map((issue) => issue.id)).toEqual(['issue-1'])
    expect(project().sheets?.find((sheet) => sheet.id === SHEETS.s)?.revisions).toHaveLength(1)
    expect(await storedPages(storage, SHEETS.s)).toEqual(['page-2-old'])
    expect(store.dirty().register).toBe(false)

    // One Undo takes both back; the hook names the touched sheet.
    expect(store.undo()).toBe(true)
    expect(store.viewOf().pages.map((page) => page.id)).toEqual(['page-1', 'page-2', 'page-3'])
    expect(store.registerState()).toBe(base)
    expect(told.at(-1)).toEqual({
      kind: 'undo',
      sheetIds: [SHEETS.s],
      before: told[0]!.after,
      after: base,
    })
    await store.flush()
    expect(project().issues?.map((issue) => issue.id)).toEqual(['issue-1', 'bulletin-1'])
    expect(await storedPages(storage, SHEETS.s)).toEqual(['page-2'])

    expect(store.redo()).toBe(true)
    expect(told.at(-1)?.kind).toBe('redo')
    expect(store.registerState()).toBe(told[0]!.after)
    await store.flush()
    expect(project().issues?.map((issue) => issue.id)).toEqual(['issue-1'])
    expect(saves).toHaveLength(3)
  })

  it('loads a sheet that is not loaded when its calibrations move with the step', async () => {
    const { store, storage } = await registerFixture([])
    expect(store.isLoaded(SHEETS.s)).toBe(false)
    const result = await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(store.registerState()),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    expect(result.status).toBe('committed')
    expect(store.isLoaded(SHEETS.s)).toBe(true)
    await store.flush()
    expect(await storedPages(storage, SHEETS.s)).toEqual(['page-2-old'])
  })

  it('patches a sheet that is not loaded in a background job, and back on Undo', async () => {
    const { store, storage, project } = await registerFixture([])
    const stored = (await storage.getRecords(PROJECT_ID, [SHEETS.s])).get(SHEETS.s)!
    const east = (stored.markups as PdfMarkup[]).find((markup) => markup.author === 'Bob')!
    // Edit of Bulletin 1 (its name) with a markup of it deleted: markups only, a patch.
    const register = store.registerState()
    const result = await store.commitRegisterStep({
      label: 'Edit issue',
      register: {
        ...register,
        issues: register.issues.map((issue) =>
          issue.id === 'bulletin-1' ? { ...issue, name: 'Bulletin 1A' } : issue,
        ),
      },
      sheets: [SHEETS.s],
      records: (_id, content) => ({
        ...content,
        markups: content.markups.filter((markup) => markup.id !== east.id),
      }),
    })
    expect(result).toEqual({ status: 'committed', sheetIds: [SHEETS.s] })
    expect(store.isLoaded(SHEETS.s)).toBe(false)
    await Promise.all(store.jobs().map((job) => job.finished))
    const ids = async () =>
      (
        (await storage.getRecords(PROJECT_ID, [SHEETS.s])).get(SHEETS.s)!.markups as PdfMarkup[]
      ).map((markup) => markup.id)
    expect(await ids()).not.toContain(east.id)
    await store.flush()
    expect(project().issues?.[1]?.name).toBe('Bulletin 1A')

    expect(store.undo()).toBe(true)
    await Promise.all(store.jobs().map((job) => job.finished))
    expect(await ids()).toContain(east.id)
    await store.flush()
    expect(project().issues?.[1]?.name).toBe('Bulletin 1')
  })

  it('refuses Undo once another writer changed the register since (IO21), and takes theirs', async () => {
    const { store, project, set } = await registerFixture()
    const base = store.registerState()
    await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(base),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    await store.flush()
    // Another tab brings in an issue.
    set({
      ...project(),
      revisionId: 'theirs',
      issues: [
        ...(project().issues ?? []),
        { id: 'bulletin-2', name: 'Bulletin 2', date: '2026-10-20', documentIds: ['vol-3'] },
      ],
    })
    const told: RegisterStepChange[] = []
    store.onRegisterStep((change) => told.push(change))
    expect(store.undo()).toBe(false)
    expect(store.historyRefusal).toBe(PROJECT_VIEW_MESSAGES.undoRegister)
    expect(told).toEqual([])
    // Their register is the store's (not undoable); the step stays where it was.
    expect(store.registerState().issues.map((issue) => issue.id)).toEqual(['issue-1', 'bulletin-2'])
    expect(store.dirty().register).toBe(false)
    expect(store.canUndo).toBe(true)
  })

  it('a register step unsaved meets another writer’s register: a conflict, no sheet written', async () => {
    const { store, project, set, saves, storage } = await registerFixture()
    await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(store.registerState()),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    set({
      ...project(),
      revisionId: 'theirs',
      issues: (project().issues ?? []).map((issue) => ({
        ...issue,
        phase: 'IFC' as const,
      })),
    })
    expect(store.registerConflict).toBe(true)
    const flushed = await store.flush()
    expect(flushed.register).toBe('conflict')
    expect(flushed.saved).toEqual([])
    expect(saves).toEqual([])
    expect(
      (await store.commitRegisterStep({ label: 'Edit issue', register: store.registerState() }))
        .status,
    ).toBe('refused')
    // Taking theirs (Q3-A): their register, and the step's records taken back as if undone.
    store.resolveRegisterConflict('theirs')
    expect(store.registerConflict).toBe(false)
    expect(store.registerState().issues.every((issue) => issue.phase === 'IFC')).toBe(true)
    expect(store.registerState().issues.map((issue) => issue.id)).toContain('bulletin-1')
    expect(store.dirty()).toEqual({ sheets: [], setup: false, register: false })
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    expect(revisionFlagsOf(view).size).toBe(0)
    expect(view.records.markups.some((markup) => markup.pageId === 'page-2')).toBe(true)
    const flushed2 = await store.flush()
    expect(flushed2.register).toBeUndefined()
    expect(saves).toEqual([])
    expect(await storedPages(storage, SHEETS.s)).toContain('page-2')
  })

  it('Take theirs drops a step’s patch of a sheet not loaded too (written back)', async () => {
    const { store, storage, project, set, saves } = await registerFixture([])
    const read = async () =>
      (
        (await storage.getRecords(PROJECT_ID, [SHEETS.s])).get(SHEETS.s)!.markups as PdfMarkup[]
      ).map((markup) => markup.id)
    const before = await read()
    const register = store.registerState()
    const gone = before[0]!
    await store.commitRegisterStep({
      label: 'Edit issue',
      register: {
        ...register,
        issues: register.issues.map((issue) =>
          issue.id === 'bulletin-1' ? { ...issue, name: 'Bulletin 1A' } : issue,
        ),
      },
      sheets: [SHEETS.s],
      records: (_id, content) => ({
        ...content,
        markups: content.markups.filter((markup) => markup.id !== gone),
      }),
    })
    await Promise.all(store.jobs().map((job) => job.finished))
    expect(await read()).not.toContain(gone)
    // Another tab renames Bulletin 1 first.
    set({
      ...project(),
      revisionId: 'theirs',
      issues: (project().issues ?? []).map((issue) =>
        issue.id === 'bulletin-1' ? { ...issue, name: 'Bulletin One' } : issue,
      ),
    })
    expect((await store.flush()).register).toBe('conflict')
    store.resolveRegisterConflict('theirs')
    await Promise.all(store.jobs().map((job) => job.finished))
    expect(await read()).toEqual(before)
    expect(store.registerState().issues[1]?.name).toBe('Bulletin One')
    expect(store.dirty().register).toBe(false)
    await store.flush()
    expect(saves).toEqual([])
    expect(project().issues?.[1]?.name).toBe('Bulletin One')
  })

  it('Take theirs after the step’s sheets were stored writes their records back', async () => {
    const fixture = await projectFixture()
    let project = fixture.project
    let race = false
    const store = fixture.open({
      project: () => project,
      storage: {
        ...fixture.storage,
        async saveRecords(...args: Parameters<typeof fixture.storage.saveRecords>) {
          const answer = await fixture.storage.saveRecords(...args)
          // Another tab saves its register while this one writes its sheets.
          if (race)
            project = {
              ...project,
              revisionId: 'theirs',
              issues: (project.issues ?? []).map((issue) => ({ ...issue, phase: 'IFC' as const })),
            }
          return answer
        },
      },
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next) {
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    await store.load([SHEETS.s])
    await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(store.registerState()),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    race = true
    const flushed = await store.flush()
    race = false
    expect(flushed.saved).toEqual([SHEETS.s])
    expect(flushed.register).toBe('conflict')
    expect(await storedPages(fixture.storage, SHEETS.s)).toEqual(['page-2-old'])
    store.resolveRegisterConflict('theirs')
    expect(store.dirty()).toEqual({ sheets: [SHEETS.s], setup: false, register: false })
    await store.flush()
    expect(await storedPages(fixture.storage, SHEETS.s)).toContain('page-2')
    expect(project.issues?.map((issue) => issue.id)).toEqual(['issue-1', 'bulletin-1'])
    expect(project.issues?.every((issue) => issue.phase === 'IFC')).toBe(true)
  })

  it('writes the sheets before the register; a crash between them leaves a readable project', async () => {
    const fixture = await projectFixture()
    let project = fixture.project
    const order: string[] = []
    let crash = false
    const storage = {
      ...fixture.storage,
      async saveRecords(...args: Parameters<typeof fixture.storage.saveRecords>) {
        order.push('sheets')
        return fixture.storage.saveRecords(...args)
      },
    }
    const store = fixture.open({
      project: () => project,
      storage,
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next) {
          if (crash) throw new Error('The tab closed.')
          order.push('register')
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    await store.load([SHEETS.s])
    await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(store.registerState()),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    expect((await store.flush()).register).toBe('saved')
    expect(order).toEqual(['sheets', 'register'])
    // Undo moves the records back onto page-2, which the stored register no longer names; the
    // register write fails after the sheets were written.
    expect(store.undo()).toBe(true)
    crash = true
    const flushed = await store.flush()
    expect(flushed.saved).toEqual([SHEETS.s])
    expect(flushed.error).toBe('The tab closed.')
    expect(await storedPages(fixture.storage, SHEETS.s)).toContain('page-2')
    expect(project.sheets?.find((sheet) => sheet.id === SHEETS.s)?.revisions).toHaveLength(1)
    // Opened again on what was stored: S-201 reads, its records on page-2 left over.
    const reopened = fixture.open({ project: () => project })
    await reopened.ready
    await reopened.load([SHEETS.s])
    expect(reopened.unreadable()).toEqual([])
    const view = reopened.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    const left = [...revisionFlagsOf(view).values()].flat()
    expect(left.length).toBeGreaterThan(0)
    expect(left.every((flag) => flag.kind === 'stays' && flag.reason === 'left-over')).toBe(true)
    // The failed register is written by the next flush.
    crash = false
    expect((await store.flush()).register).toBe('saved')
    expect(project.sheets?.find((sheet) => sheet.id === SHEETS.s)?.revisions).toHaveLength(2)
  })

  it('a sheet write that fails leaves the register unwritten (it waits for the sheets)', async () => {
    const fixture = await projectFixture()
    let project = fixture.project
    let fail = true
    const saves: ProjectDocument[] = []
    const store = fixture.open({
      project: () => project,
      storage: {
        ...fixture.storage,
        async saveRecords(...args: Parameters<typeof fixture.storage.saveRecords>) {
          if (fail) throw new Error('Storage is full.')
          return fixture.storage.saveRecords(...args)
        },
      },
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next) {
          saves.push(next)
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    await store.load([SHEETS.s])
    await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(store.registerState()),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    const flushed = await store.flush()
    expect(flushed.error).toBe('Storage is full.')
    expect(flushed.register).toBe('waiting')
    expect(saves).toEqual([])
    // What is stored is the project before the step, whole.
    const reopened = fixture.open({ project: () => project })
    await reopened.load([SHEETS.s])
    expect(reopened.unreadable()).toEqual([])
    expect(revisionFlagsOf(reopened.viewOf()).size).toBe(0)
    fail = false
    const again = await store.flush()
    expect(again.saved).toEqual([SHEETS.s])
    expect(again.register).toBe('saved')
  })

  it('leaves a loaded sheet’s records on a page the step removes as left over; Undo picks them up', async () => {
    const { store, storage } = await registerFixture()
    const base = store.registerState()
    const left = await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(base),
    })
    expect(left.status).toBe('committed')
    expect(store.unreadable()).toEqual([])
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    const onPage2 = view.records.markups.filter((markup) => markup.pageId === 'page-2')
    expect(onPage2.length).toBeGreaterThan(0)
    for (const markup of onPage2)
      expect(revisionFlagsOf(view).get(markup.id)).toContainEqual({
        kind: 'stays',
        sheetId: SHEETS.s,
        reason: 'left-over',
        at: 'page-2',
      })
    // Saved as they are, on their stored page.
    expect((await store.flush()).register).toBe('saved')
    expect(await storedPages(storage, SHEETS.s)).toContain('page-2')
    expect(store.undo()).toBe(true)
    const back = store.viewOf()
    expect(back.records.markups.filter((markup) => markup.pageId === 'page-2')).toHaveLength(
      onPage2.length,
    )
    expect([...revisionFlagsOf(back).values()].flat().some((f) => f.kind === 'stays')).toBe(false)
  })

  it('refuses a step made from a register that moved on, or without a register source', async () => {
    const { store } = await registerFixture()
    const stale = store.registerState()
    const done = await store.commitRegisterStep({
      label: 'Delete issue',
      register: deleteBulletin(stale),
      sheets: [SHEETS.s],
      records: moveDown,
    })
    expect(done.status).toBe('committed')
    expect(
      await store.commitRegisterStep({ label: 'Again', register: stale, base: stale }),
    ).toEqual({ status: 'refused', message: PROJECT_VIEW_MESSAGES.stale })
    const fixture = await projectFixture()
    const plain = fixture.open()
    expect(
      await plain.commitRegisterStep({ label: 'Edit', register: plain.registerState() }),
    ).toEqual({ status: 'refused', message: PROJECT_VIEW_MESSAGES.registerReadOnly })
  })
})

describe('the project store: the set as issued (issued-sets-and-synced-scrolling.md, IS-1)', () => {
  const asOf: ProjectScrollFilter = { asOfIssueId: 'issue-1' }
  const pageIds = (document: PdfDocument) => document.pages.map((page) => page.id)

  /** S-201's stored records as they were on its first revision, kept as that revision's snapshot. */
  async function withSnapshot() {
    const fixture = await opened()
    const stored = (await fixture.storage.getRecords(PROJECT_ID, [SHEETS.s])).get(SHEETS.s)!
    const old = (list: readonly unknown[]) =>
      (list as { pageId: string }[]).map((record) => ({ ...record, pageId: 'page-2-old' }))
    const snapshotKey = revisionSnapshotId(SHEETS.s, 'page-2-old')
    await fixture.storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: snapshotKey,
          baseRevision: null,
          records: {
            pdfSchemaVersion: stored.pdfSchemaVersion,
            setupRevision: stored.setupRevision,
            markups: old(stored.markups),
            groups: old(stored.groups),
            calibrations: old(stored.calibrations),
          },
        },
      ],
    })
    return { ...fixture, stored }
  }

  it('holds the earlier revision as a page, its records from the snapshot once read', async () => {
    const { store, stored } = await withSnapshot()
    const before = store.viewOf(undefined, asOf)
    expect(pageIds(before)).toEqual(['page-1', 'page-2-old', 'page-3'])
    // Not read yet: S-201 is unloaded in the set as issued, its live records never shown there.
    expect(projectViewMeta(before)?.unloaded.has(SHEETS.s)).toBe(true)
    expect(before.records.markups.some((markup) => markup.pageId === 'page-2')).toBe(false)
    expect(projectViewMeta(before)?.readOnly).toBe(true)
    // The window reaches it: the snapshot is read through `load`.
    await store.load(store.scroll(asOf))
    const view = store.viewOf(undefined, asOf)
    expect(pageIds(view)).toEqual(['page-1', 'page-2-old', 'page-3'])
    const onOld = view.records.markups.filter((markup) => markup.pageId === 'page-2-old')
    expect(ids(onOld)).toEqual(ids(stored.markups as { id: string }[]))
    expect(projectViewMeta(view)?.earlier?.has(SHEETS.s)).toBe(true)
    expect(projectViewMeta(view)?.sheets.has(SHEETS.s)).toBe(false)
    // A-101 is still current: its live records.
    expect(view.records.markups.some((markup) => markup.pageId === 'page-1')).toBe(true)
    expect(validatePdfDocument(view)).toEqual([])
    // The earlier page draws from its own revision's file.
    expect(store.contentOf({ documentId: view.documentId, pageId: 'page-2-old' })?.fileKey).toBe(
      sha(20),
    )
    // The current set is unchanged.
    expect(pageIds(store.viewOf())).toEqual(['page-1', 'page-2', 'page-3'])
  })

  it('without a snapshot, shows the records stored on that revision’s pages', async () => {
    const { store } = await opened()
    await store.load(store.scroll(asOf))
    const view = store.viewOf(undefined, asOf)
    const live = store.viewOf()
    expect(view.records.markups.filter((markup) => markup.pageId === 'page-2-old')).toEqual(
      live.pageVersions?.length
        ? live.records.markups.filter((markup) => markup.pageId === 'page-2-old')
        : [],
    )
    expect(projectViewMeta(view)?.unloaded.has(SHEETS.s)).toBe(false)
  })

  it('refuses every edit through it; the current set still edits', async () => {
    const { store } = await withSnapshot()
    await store.load(store.scroll(asOf))
    const view = store.viewOf(undefined, asOf)
    const target = view.records.markups.find((markup) => markup.pageId === 'page-1')!
    const refused = store.run(deleteMarkupsMutation([target.id]), { scroll: asOf })
    expect(refused).toEqual({ status: 'rejected', errors: [READ_ONLY_SET_MESSAGE] })
    const candidate = clonePdfDocument(view)
    candidate.records.markups = candidate.records.markups.filter((m) => m.id !== target.id)
    expect(store.applyView(view, candidate).status).toBe('rejected')
    expect(store.checkView?.(view, candidate)).toBe(READ_ONLY_SET_MESSAGE)
    // An unchanged candidate is no change, not a refusal.
    expect(store.applyView(view, clonePdfDocument(view)).status).toBe('no-change')
    expect(store.run(deleteMarkupsMutation([target.id])).status).toBe('committed')
  })

  it('a scoped tab store edits nothing in the set as issued; the default stays the current set', async () => {
    const { store } = await withSnapshot()
    const tab = scopedProjectStore(store, { scroll: () => asOf, documentId: 'sheets.tab~b' })
    await tab.load(tab.scroll())
    expect(pageIds(tab.viewOf())).toEqual(['page-1', 'page-2-old', 'page-3'])
    const target = tab.viewOf().records.markups[0]!
    expect(tab.run(deleteMarkupsMutation([target.id])).status).toBe('rejected')
    // The store's default never takes a set as issued (IS4: followers keep the current set).
    store.setScroll(asOf)
    expect(pageIds(store.viewOf())).toEqual(['page-1', 'page-2', 'page-3'])
  })
})
