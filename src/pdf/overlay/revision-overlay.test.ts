import { describe, expect, it } from 'vitest'
import type { ProjectDocument } from '../../persistence/project-document'
import { createDocumentSource } from '../compare/document-source'
import { PROJECT_ID, projectFixture, SHEETS } from '../store/project-test-fixtures'
import { createLiveOverlayStore } from './live-overlay-store'
import {
  createRevisionOverlayStore,
  currentRevisionLabel,
  exclusiveOverlays,
  REVISION_OVERLAY,
  REVISION_OVERLAY_REASONS,
  REVISION_OVERLAY_REFUSAL,
  revisionButtonLabel,
  currentRevisionPageOf,
  revisionPicker,
  revisionOverlayModel,
  revisionOverlayOf,
  revisionOverlayOfRows,
  revisionOverlayChoices,
  revisionOverlayCompare,
  revisionOverlayMenu,
  revisionOverlayOffer,
  revisionOverlayPlacement,
} from './revision-overlay'

const TAB = `sheets.${PROJECT_ID}`
const PAGE = { id: 'page-2', widthMm: 900, heightMm: 600, rotation: 0 as const }

/** The fixture with S-201's Rev 1 aligned 5 mm up from the revision before it. */
async function aligned(): Promise<ProjectDocument> {
  const { project } = await projectFixture()
  return {
    ...project,
    sheets: project.sheets!.map((sheet) =>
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
}

describe('Overlay on a project tab (SR5)', () => {
  it('offers the revision before the sheet in view, none on a first revision', async () => {
    const project = await aligned()
    expect(revisionOverlayOffer(project, 'page-2')).toEqual({
      sheetId: SHEETS.s,
      pageId: 'page-2',
      overlaidPageId: 'page-2-old',
      label: 'Bulletin 1',
      older: 'Rev #1 (Issue 1)',
    })
    expect(revisionOverlayOffer(project, 'page-1')).toBeNull()
    expect(revisionOverlayOffer(project, 'gone')).toBeNull()
    expect(revisionOverlayOffer(null, 'page-2')).toBeNull()
  })

  it('draws the older revision under the shown one through the stored alignment', async () => {
    const project = await aligned()
    const state = revisionOverlayOf(TAB, revisionOverlayOffer(project, 'page-2')!)
    const model = revisionOverlayModel(state, project, PAGE)!
    expect(model.label).toBe('S-201 #1 on Rev 1')
    expect(model.button).toBe('Rev #1')
    // The legend's words: the newer revision is the one shown.
    expect(model.shown).toBe('Rev 1')
    expect(model.overlaidNewer).toBe(false)
    expect(model.unaligned).toBe(false)
    const [view] = model.views.get('page-2')!
    expect(view.boxMm).toEqual({ minX: 0, minY: 0, maxX: 900, maxY: 600 })
    const [source] = view.sources
    // The older revision's own page (its file's document), tinted as Overlay Pages' second row.
    expect(source).toMatchObject({
      documentId: 'vol-1',
      pageId: 'page-2-old',
      color: REVISION_OVERLAY.color,
      fit: 'linked',
      title: 'Issue 1',
    })
    expect(source.transform).toEqual([1, 0, -0, 1, 0, 5])
  })

  it('lays the pages’ corners together when the register has no alignment', async () => {
    const { project } = await projectFixture()
    const state = revisionOverlayOf(TAB, revisionOverlayOffer(project, 'page-2')!)
    const model = revisionOverlayModel(state, project, PAGE)!
    expect(model.unaligned).toBe(true)
    expect(model.views.get('page-2')![0].sources[0].transform).toEqual([1, 0, -0, 1, 0, 0])
  })

  it('places an unaligned revision as the pages are displayed, not sideways (RL-0)', async () => {
    const { project } = await projectFixture()
    const state = revisionOverlayOf(TAB, revisionOverlayOffer(project, 'page-2')!)
    const current = { ...PAGE, widthMm: 1066.8, heightMm: 762 }
    const old = { widthMm: 762, heightMm: 1066.8, rotation: 90 as const }
    const model = revisionOverlayModel(state, project, current, old)!
    expect(model.unaligned).toBe(true)
    const [source] = model.views.get('page-2')![0].sources
    expect(source.fit).toBe('not aligned · lower-left corners together')
    const [a, b, c, d, e, f] = source.transform
    expect([a, b, c, d, e, f].map((value) => Math.round(value * 1e6) / 1e6 + 0)).toEqual([
      0, -1, 1, 0, 0, 762,
    ])
    // Compare's clouds on the overlay take the same placement.
    const overlay = revisionOverlayCompare(state, TAB, project, (pageId) =>
      pageId === 'page-2' ? current : old,
    )!
    expect(overlay.transform).toEqual({
      scale: 1,
      rotationDeg: 270,
      translateMm: { x: 0, y: 762 },
    })
    // A stored alignment still wins.
    const linked = await aligned()
    expect(revisionOverlayModel(state, linked, current, old)!.unaligned).toBe(false)
    expect(revisionOverlayCompare(state, TAB, linked, () => old)!.transform.translateMm).toEqual({
      x: 0,
      y: 5,
    })
  })

  it('draws nothing when the page or the revisions are not the state’s', async () => {
    const project = await aligned()
    const state = revisionOverlayOf(TAB, revisionOverlayOffer(project, 'page-2')!)
    expect(revisionOverlayModel(state, project, { ...PAGE, id: 'page-1' })).toBeNull()
    expect(revisionOverlayModel({ ...state, overlaidPageId: 'page-1' }, project, PAGE)).toBeNull()
    expect(revisionOverlayModel({ ...state, overlaidPageId: 'page-2' }, project, PAGE)).toBeNull()
    expect(revisionOverlayModel(state, null, PAGE)).toBeNull()
  })

  it('draws with the Overlay menu’s placement, under by default (OV4)', () => {
    expect(revisionOverlayPlacement({ placement: null })).toBe('under')
    expect(revisionOverlayPlacement({ placement: 'over' })).toBe('over')
  })

  it('overlays a later revision on an earlier one through the inverse alignment (OV8)', async () => {
    const project = await aligned()
    const state = revisionOverlayOf(TAB, {
      sheetId: SHEETS.s,
      pageId: 'page-2-old',
      overlaidPageId: 'page-2',
    })
    const model = revisionOverlayModel(state, project, { ...PAGE, id: 'page-2-old' })!
    expect(model.label).toBe('S-201 Rev 1 on #1')
    expect(model.shown).toBe('Rev #1')
    expect(model.overlaidNewer).toBe(true)
    expect(model.views.get('page-2-old')![0].sources[0].transform[5]).toBeCloseTo(-5, 9)
  })

  it('Revision ▸ lists the other revisions newest first, unaligned ones marked (OV3)', async () => {
    const project = await aligned()
    expect(revisionOverlayChoices(project, 'page-2')).toEqual([
      { pageId: 'page-2-old', label: 'Rev #1 · Issue 1 · 2026-09-01', aligned: true },
    ])
    expect(revisionOverlayChoices((await projectFixture()).project, 'page-2')[0].aligned).toBe(
      false,
    )
    // A later revision from an earlier one shown (OV8); none on a sheet with one revision.
    expect(revisionOverlayChoices(project, 'page-2-old').map((row) => row.pageId)).toEqual([
      'page-2',
    ])
    expect(revisionOverlayChoices(project, 'page-1')).toEqual([])
    const store = createRevisionOverlayStore()
    const menu = () => {
      const state = store.get()
      return revisionOverlayMenu({
        documentId: TAB,
        project,
        pageId: 'page-2',
        state,
        model: state && revisionOverlayModel(state, project, PAGE),
        store,
      })!
    }
    expect(menu()).toMatchObject({ on: false, chosen: null, button: null })
    menu().onChoose('page-2-old')
    expect(menu()).toMatchObject({ on: true, chosen: 'page-2-old', button: 'Rev #1' })
    expect(menu().views).toHaveLength(1)
    menu().onEnd()
    expect(store.get()).toBeNull()
  })

  it('Overlay Pages’ Show on sheet takes two revisions of one sheet, older second', async () => {
    const project = await aligned()
    const fixture = await projectFixture()
    const store = fixture.open({ documentId: TAB, project: () => project })
    await store.ready
    const source = createDocumentSource({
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
      sheetFile: async () => null,
    })
    const row = (pageId: string, color = '#ff0000') => ({
      page: { documentId: TAB, pageId },
      color,
    })
    expect(revisionOverlayOfRows(source, [row('page-2'), row('page-2-old', '#00ff00')])).toEqual({
      documentId: TAB,
      sheetId: SHEETS.s,
      pageId: 'page-2',
      overlaidPageId: 'page-2-old',
      color: '#00ff00',
    })
    expect(revisionOverlayOfRows(source, [row('page-2-old'), row('page-2')])).toBe(
      REVISION_OVERLAY_REFUSAL,
    )
    expect(revisionOverlayOfRows(source, [row('page-2'), row('page-1')])).toBe(
      REVISION_OVERLAY_REFUSAL,
    )
    expect(revisionOverlayOfRows(source, [row('page-2')])).toBe(REVISION_OVERLAY_REFUSAL)
  })

  it('Rev ▾ lists the revisions newest first, opens an earlier one and goes back (`OV-3`)', async () => {
    const project = await aligned()
    const opened: (string | null)[] = []
    const history = [
      { pageId: 'page-2-old', label: 'S-201 #1 · Issue 1', current: false },
      { pageId: 'page-2', label: 'S-201 Rev 1 · Bulletin 1', current: true },
    ]
    const picker = (shownPageId: string | null, documentId: string | null = TAB) =>
      revisionPicker({
        documentId,
        project: documentId ? project : null,
        pageId: 'page-2',
        shownPageId,
        history,
        change: 'Rev 1 (Bulletin 1): 2 changes',
        onOpen: (pageId) => opened.push(pageId),
        onBack: () => opened.push(null),
      })
    // Labelled with the revision shown by its issue.
    const onTab = picker(null)
    expect(onTab).toMatchObject({ label: 'Bulletin 1', earlier: false, reason: null })
    expect(onTab.rows.map((row) => [row.pageId, row.current, row.checked])).toEqual([
      ['page-2', true, true],
      ['page-2-old', false, false],
    ])
    onTab.onChoose('page-2')
    onTab.onChoose('page-2-old')
    const inVersions = picker('page-2-old')
    expect(inVersions).toMatchObject({ label: 'Issue 1', earlier: true })
    expect(inVersions.rows.find((row) => row.checked)?.pageId).toBe('page-2-old')
    inVersions.onChoose('page-2')
    expect(opened).toEqual(['page-2-old', null])
    expect(currentRevisionPageOf(project, 'page-2-old')).toBe('page-2')
    // Off with why: one revision, or not a project's sheets.
    expect(
      revisionPicker({
        ...{ documentId: TAB, project, pageId: 'page-1', shownPageId: null },
        history: [],
        onOpen() {},
        onBack() {},
      }),
    ).toMatchObject({ label: 'Issue 1', reason: REVISION_OVERLAY_REASONS.noRevision, rows: [] })
    expect(picker(null, null)).toMatchObject({
      label: 'Rev',
      reason: REVISION_OVERLAY_REASONS.notProject,
      change: null,
    })
    expect(revisionButtonLabel('Rev 2')).toBe('Rev 2')
    // A set as issued (IS6): the tab shows the old revision; the current one opens in Versions.
    const issued = (shownPageId: string | null) =>
      revisionPicker({
        documentId: TAB,
        project,
        pageId: 'page-2-old',
        shownPageId,
        history,
        inIssuedSet: true,
        onOpen: (pageId) => opened.push(pageId),
        onBack: () => opened.push(null),
      })
    opened.length = 0
    const onIssued = issued(null)
    expect(onIssued.rows.find((row) => row.checked)?.pageId).toBe('page-2-old')
    expect(onIssued.earlier).toBe(true)
    onIssued.onChoose('page-2')
    issued('page-2').onChoose('page-2-old')
    expect(opened).toEqual(['page-2', null])
  })

  it('names the current revision by its issue, else its label; the older one with its issue', async () => {
    const base = await aligned()
    const project: ProjectDocument = {
      ...base,
      issues: [
        ...base.issues!,
        { id: 'cd-100', name: '100CD', date: '2026-10-20', documentIds: ['vol-1'] },
      ],
      sheets: base.sheets!.map((sheet) =>
        sheet.id === SHEETS.s
          ? {
              ...sheet,
              revisions: [
                { ...sheet.revisions[0], issueId: 'bulletin-1' },
                { ...sheet.revisions[1], issueId: 'cd-100' },
              ],
            }
          : sheet,
      ),
    }
    expect(currentRevisionLabel(project, 'page-2')).toBe('100CD')
    expect(currentRevisionLabel(project, 'gone')).toBeNull()
    expect(revisionOverlayOffer(project, 'page-2')).toMatchObject({
      label: '100CD',
      older: 'Rev #1 (Bulletin 1)',
    })
    // An issue the project does not hold: the revision label.
    const noIssue: ProjectDocument = {
      ...base,
      sheets: base.sheets!.map((sheet) =>
        sheet.id === SHEETS.s
          ? { ...sheet, revisions: sheet.revisions.map((each) => ({ ...each, issueId: 'gone' })) }
          : sheet,
      ),
    }
    expect(currentRevisionLabel(noIssue, 'page-2')).toBe('Rev 1')
  })

  it('one overlay at a time: Rev on turns the live overlay off, and the reverse', () => {
    const revision = createRevisionOverlayStore()
    const live = createLiveOverlayStore()
    const stop = exclusiveOverlays(revision, live)
    const state = revisionOverlayOf(TAB, {
      sheetId: SHEETS.s,
      pageId: 'page-2',
      overlaidPageId: 'page-2-old',
    })
    live.set({ preset: 'level-below' })
    revision.set(state)
    expect(live.get().settings.preset).toBe('none')
    expect(revision.get()).not.toBeNull()
    live.set({ preset: 'level-below' })
    expect(revision.get()).toBeNull()
    // The look changing does not turn the live overlay off again.
    revision.set(state)
    live.set({ opacity: 0.5 })
    expect(revision.get()).not.toBeNull()
    stop()
    live.set({ preset: 'level-above' })
    expect(revision.get()).not.toBeNull()
  })
})
