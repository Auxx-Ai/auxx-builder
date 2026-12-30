/**
 * Markups follow the sheet: records drawn on an earlier revision shown on the current one through
 * the register's alignments (drawn, hit-tested, listed from the view and the query), written back
 * as stored until edited, rewritten into the current revision on their first edit; a corrected
 * alignment moves them with no data change; a failed or missing one leaves them on their revision,
 * flagged; calibrations divide their ratio by the scale; changed areas flag markups.
 */
import { describe, expect, it } from 'vitest'
import { transformMarkupsMutation, markupExtent } from '../commands/markups'
import type { PdfCalibration } from '../model/calibration'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'
import { validatePdfDocument } from '../model/validation'
import type { ProjectDocument } from '../../persistence/project-document'
import type { RevisionAlignment } from '../../persistence/project-register'
import { restoreStoredRecords, revisionFlagsOf } from './project-alignment'
import { PROJECT_ID, projectFixture, SHEETS } from './project-test-fixtures'

const T: PdfSimilarityTransform = { scale: 2, rotationDeg: 90, translateMm: { x: 900, y: 50 } }

const alignment = (overrides: Partial<RevisionAlignment> = {}): RevisionAlignment => ({
  fromRevision: 'page-2-old',
  transform: T,
  method: 'grid',
  residualMm: 0.2,
  confidence: 'auto-good',
  ...overrides,
})

/** The project with S-201's current revision aligned (or not) onto page-2-old. */
const withAlignment = (project: ProjectDocument, value: RevisionAlignment | null) => ({
  ...project,
  sheets: project.sheets!.map((sheet) =>
    sheet.id !== SHEETS.s
      ? sheet
      : {
          ...sheet,
          revisions: sheet.revisions.map((revision, index) =>
            index === 1
              ? value
                ? { ...revision, alignment: value }
                : { ...revision, alignment: undefined }
              : revision,
          ),
        },
  ),
})

/** The fixture with S-201's records stored on its earlier revision (drawn before Bulletin 1). */
async function setup(
  value: RevisionAlignment | null = alignment(),
  ownScaleOnCurrent = false,
  /** The own scale's ratio; absent: the earlier one's (a scale carried over at intake). */
  ownRatio?: number,
) {
  const fixture = await projectFixture()
  const before = fixture.storage.stored(PROJECT_ID, SHEETS.s)!
  const onOld = <T extends { pageId: string }>(list: readonly unknown[]) =>
    (list as T[]).map((record) => ({ ...record, pageId: 'page-2-old' }))
  await fixture.storage.saveRecords(PROJECT_ID, {
    writes: [
      {
        sheetId: SHEETS.s,
        baseRevision: before.revision,
        records: {
          pdfSchemaVersion: before.pdfSchemaVersion,
          setupRevision: before.setupRevision,
          markups: onOld(before.markups),
          groups: onOld(before.groups),
          calibrations: [
            ...onOld(before.calibrations),
            // Someone calibrated the new revision already.
            ...(ownScaleOnCurrent
              ? [
                  {
                    ...(before.calibrations as PdfCalibration[])[0],
                    id: 'own',
                    pageId: 'page-2',
                    ...(ownRatio !== undefined ? { ratio: ownRatio } : {}),
                  },
                ]
              : []),
          ],
        },
      },
    ],
  })
  let project: ProjectDocument = withAlignment(fixture.project, value)
  const store = fixture.open({ project: () => project })
  await store.ready
  await store.load([SHEETS.a, SHEETS.s])
  const stored = fixture.storage.stored(PROJECT_ID, SHEETS.s)!
  return {
    ...fixture,
    store,
    stored,
    setProject(next: ProjectDocument) {
      project = next
      store.refresh()
    },
    project: () => project,
  }
}

const storedMarkups = (stored: { markups: unknown[] }) => stored.markups as PdfMarkup[]
const s201 = (markups: readonly PdfMarkup[], stored: PdfMarkup[]) => {
  const ids = new Set(stored.map((markup) => markup.id))
  return markups.filter((markup) => ids.has(markup.id))
}
const eastOf = (list: readonly PdfMarkup[]) =>
  list.find((markup) => markup.kind === 'measure-area' && markup.author === 'Bob')!

describe('markups follow the sheet: read-time mapping', () => {
  it('draws, hits and lists earlier-revision markups on the current revision in its coordinates', async () => {
    const { store, stored } = await setup()
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    const shown = s201(view.records.markups, storedMarkups(stored))
    expect(shown.length).toBe(stored.markups.length)
    expect(shown.every((markup) => markup.pageId === 'page-2')).toBe(true)
    // No earlier page version is needed: everything moved.
    expect(view.pageVersions ?? []).toEqual([])
    const original = eastOf(storedMarkups(stored)) as PdfMarkup & {
      geometry: { loops: { x: number; y: number }[][] }
    }
    const east = eastOf(shown) as typeof original
    expect(east.geometry.loops[0]).toEqual(
      original.geometry.loops[0].map((p) => applySimilarity(T, p)),
    )
    // Hit-testing reads the view's geometry: its extent is the mapped one.
    const extent = markupExtent(east)
    const corner = applySimilarity(T, { x: 2 * 304.8, y: 0 })
    expect(extent.minX).toBeLessThanOrEqual(corner.x + 1e-6)
    expect(extent.maxX).toBeGreaterThanOrEqual(corner.x - 1e-6)
    // Listed (Markups List, CSV export) and queried in the same coordinates.
    const listed = store.query.listEntries().map((entry) => entry.markup)
    expect(eastOf(listed)).toEqual(east)
    const records = await store.query.records({ kinds: ['measure-area'] })
    expect(eastOf(records.map((record) => record as PdfMarkup))).toMatchObject({
      pageId: 'page-2',
    })
  })

  it('maps calibrations: the ratio divided by the scale', async () => {
    const { store, stored } = await setup()
    const view = store.viewOf()
    const ids = new Set((stored.calibrations as PdfCalibration[]).map((c) => c.id))
    const shown = view.records.calibrations.filter((c) => ids.has(c.id))
    expect(shown).toHaveLength(1)
    expect(shown[0]).toMatchObject({ pageId: 'page-2', ratio: 0.5 })
    // A measurement's value stays: twice as large on paper at half the real mm per paper mm.
    expect((stored.calibrations as PdfCalibration[])[0].ratio).toBe(1)
  })

  it('writes nothing for the moved sheet while nothing on it changes', async () => {
    const { store, storage, stored } = await setup()
    store.viewOf()
    const result = store.run((draft) => {
      draft.records.markups = draft.records.markups.filter(
        (markup) => !(markup.pageId === 'page-1' && markup.kind === 'measure-area'),
      )
    })
    expect(result.status).toBe('committed')
    await store.flush()
    expect(storage.stored(PROJECT_ID, SHEETS.s)!.revision).toBe(stored.revision)
  })

  it('rewrites a markup into the current revision on its first edit; the rest stay as stored', async () => {
    const { store, storage, stored } = await setup()
    const view = store.viewOf()
    const east = eastOf(s201(view.records.markups, storedMarkups(stored)))
    const result = store.run(
      transformMarkupsMutation([east.id], { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 0 }),
    )
    expect(result.status).toBe('committed')
    await store.flush()
    const written = storage.stored(PROJECT_ID, SHEETS.s)!
    const markups = storedMarkups(written)
    const moved = eastOf(markups) as PdfMarkup & { geometry: { loops: { x: number }[][] } }
    expect(moved.pageId).toBe('page-2')
    expect(moved.geometry.loops[0][0].x).toBeCloseTo(
      (eastOf(view.records.markups) as typeof moved).geometry.loops[0][0].x + 5,
    )
    // The others are written back as they were stored: on the earlier revision, unmapped.
    const others = markups.filter((markup) => markup.id !== east.id)
    expect(others).toEqual(storedMarkups(stored).filter((markup) => markup.id !== east.id))
    expect(others.every((markup) => markup.pageId === 'page-2-old')).toBe(true)
    expect((written.calibrations as PdfCalibration[])[0]).toMatchObject({
      pageId: 'page-2-old',
      ratio: 1,
    })
    // And the view still shows every one of them on the current revision.
    const again = store.viewOf()
    expect(validatePdfDocument(again)).toEqual([])
    expect(s201(again.records.markups, markups).every((markup) => markup.pageId === 'page-2')).toBe(
      true,
    )
  })

  it('a corrected alignment moves every markup without changing stored data', async () => {
    const { store, stored, storage, setProject, project } = await setup()
    const first = eastOf(store.viewOf().records.markups)
    const corrected: PdfSimilarityTransform = {
      scale: 1,
      rotationDeg: 0,
      translateMm: { x: 3, y: 4 },
    }
    setProject(
      withAlignment(project(), alignment({ transform: corrected, confidence: 'confirmed' })),
    )
    const second = eastOf(store.viewOf().records.markups) as PdfMarkup & {
      geometry: { loops: { x: number; y: number }[][] }
    }
    expect(second).not.toEqual(first)
    const original = eastOf(storedMarkups(stored)) as typeof second
    expect(second.geometry.loops[0]).toEqual(
      original.geometry.loops[0].map((p) => applySimilarity(corrected, p)),
    )
    expect(storage.stored(PROJECT_ID, SHEETS.s)!.revision).toBe(stored.revision)
  })
})

describe('markups follow the sheet: failed, pending, poor and changed', () => {
  it('a failed alignment leaves the markups on the earlier revision, flagged', async () => {
    const { store, stored } = await setup(alignment({ confidence: 'failed' }))
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    const shown = s201(view.records.markups, storedMarkups(stored))
    expect(shown.every((markup) => markup.pageId === 'page-2-old')).toBe(true)
    expect(view.pageVersions?.map((page) => page.id)).toEqual(['page-2-old'])
    const flags = revisionFlagsOf(view)
    expect(flags.get(shown[0].id)).toEqual([
      { kind: 'stays', sheetId: SHEETS.s, reason: 'failed', at: 'page-2' },
    ])
  })

  it('without an alignment (not made yet) the markups stay, flagged pending', async () => {
    const { store, stored } = await setup(null)
    const view = store.viewOf()
    const shown = s201(view.records.markups, storedMarkups(stored))
    expect(shown.every((markup) => markup.pageId === 'page-2-old')).toBe(true)
    expect(revisionFlagsOf(view).get(shown[0].id)?.[0]).toMatchObject({ reason: 'pending' })
  })

  it('flags markups shown through a poor alignment, and those over a changed area', async () => {
    const { store, stored, setProject, project } = await setup(
      alignment({ confidence: 'auto-poor' }),
    )
    const original = eastOf(storedMarkups(stored))
    const at = markupExtent(eastOf(store.viewOf().records.markups))
    const box = { minX: at.minX - 1, minY: at.minY - 1, maxX: at.minX + 1, maxY: at.minY + 1 }
    setProject({
      ...project(),
      // The bulletin's Compare result (not the initial set's: it replaced nothing).
      issues: project().issues!.map((issue) =>
        issue.id !== 'bulletin-1'
          ? issue
          : {
              ...issue,
              compare: [
                {
                  sheetId: SHEETS.s,
                  older: { documentId: 'vol-1', pageId: 'page-2-old' },
                  newer: { documentId: 'vol-2', pageId: 'page-2' },
                  regions: [{ change: 'changed' as const, olderMm: box, newerMm: box }],
                },
              ],
            },
      ),
    })
    const flags = revisionFlagsOf(store.viewOf()).get(original.id)!
    expect(flags.map((flag) => flag.kind)).toEqual(['poor', 'changed'])
    expect(flags[1]).toMatchObject({ issueId: 'bulletin-1', boxMm: box })
  })

  it('flags by geometry: a box between a count’s points is not on it; one that stays is tested on its revision', async () => {
    const { store, stored, setProject, project } = await setup()
    const countOf = (list: readonly PdfMarkup[]) =>
      list.find((markup) => markup.kind === 'measure-count') as PdfMarkup & {
        geometry: { points: { x: number; y: number }[] }
      }
    const original = countOf(storedMarkups(stored))
    const shown = countOf(store.viewOf().records.markups)
    const around = (p: { x: number; y: number }, r: number) => ({
      minX: p.x - r,
      minY: p.y - r,
      maxX: p.x + r,
      maxY: p.y + r,
    })
    const [a, b] = shown.geometry.points
    // Between the shown points: inside the count's bounding box, on neither point.
    const between = around({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 0.2)
    const onPoint = around(a, 0.2)
    const compare = (newerMm: typeof between, olderMm = newerMm) => ({
      ...project(),
      // The bulletin's Compare result (not the initial set's: it replaced nothing).
      issues: project().issues!.map((issue) =>
        issue.id !== 'bulletin-1'
          ? issue
          : {
              ...issue,
              compare: [
                {
                  sheetId: SHEETS.s,
                  older: { documentId: 'vol-1', pageId: 'page-2-old' },
                  newer: { documentId: 'vol-2', pageId: 'page-2' },
                  regions: [{ change: 'changed' as const, olderMm, newerMm }],
                },
              ],
            },
      ),
    })
    setProject(compare(between))
    expect(revisionFlagsOf(store.viewOf()).get(original.id)).toBeUndefined()
    setProject(compare(onPoint))
    expect(revisionFlagsOf(store.viewOf()).get(original.id)).toEqual([
      { kind: 'changed', sheetId: SHEETS.s, issueId: 'bulletin-1', boxMm: onPoint },
    ])
    // The alignment failed: the count stays on page-2-old, tested against the older box.
    const older = around(original.geometry.points[1], 0.2)
    setProject(withAlignment(compare(onPoint, older), alignment({ confidence: 'failed' })))
    expect(revisionFlagsOf(store.viewOf()).get(original.id)).toEqual([
      { kind: 'stays', sheetId: SHEETS.s, reason: 'failed', at: 'page-2' },
      { kind: 'changed', sheetId: SHEETS.s, issueId: 'bulletin-1', boxMm: older },
    ])
  })

  it('a calibration that would be a second page scale on the current revision stays', async () => {
    const { store, stored } = await setup(alignment(), true, 2)
    const view = store.viewOf()
    expect(validatePdfDocument(view)).toEqual([])
    const old = (stored.calibrations as PdfCalibration[]).find((c) => c.id !== 'own')!
    expect(view.records.calibrations.find((c) => c.id === old.id)?.pageId).toBe('page-2-old')
    expect(view.records.calibrations.find((c) => c.id === 'own')?.pageId).toBe('page-2')
    expect(revisionFlagsOf(view).get(old.id)?.[0]).toMatchObject({ reason: 'conflict' })
    // The markups still follow.
    expect(eastOf(view.records.markups).pageId).toBe('page-2')
  })
})

describe('a page scale carried over at intake (WO-2)', () => {
  it('leaves the earlier page scale of the same ratio on its revision, unflagged', async () => {
    for (const value of [alignment(), null]) {
      const { store, stored } = await setup(value, true)
      const view = store.viewOf()
      expect(validatePdfDocument(view)).toEqual([])
      const old = (stored.calibrations as PdfCalibration[]).find((c) => c.id !== 'own')!
      expect(view.records.calibrations.find((c) => c.id === old.id)?.pageId).toBe('page-2-old')
      expect(revisionFlagsOf(view).get(old.id)).toBeUndefined()
    }
  })
})

describe('restoreStoredRecords', () => {
  const group: PdfMarkupGroup = { id: 'g', pageId: 'old', name: 'Group', rotationDeg: 0 }
  const markup = (id: string, x: number, pageId = 'old') =>
    ({
      id,
      kind: 'line',
      pageId,
      groupId: 'g',
      modifiedAt: 't',
      geometry: { start: { x, y: 0 }, end: { x: x + 1, y: 0 } },
    }) as unknown as PdfMarkup
  it('rewrites a whole group when one member changed', () => {
    const stored = {
      setupRevision: 0,
      markups: [markup('a', 0), markup('b', 5)],
      groups: [group],
      calibrations: [],
    }
    const shownA = markup('a', 10, 'new')
    const shownB = markup('b', 15, 'new')
    const shownGroup = { ...group, pageId: 'new' }
    const moved = {
      markups: new Map([
        ['a', { original: stored.markups[0], shown: shownA }],
        ['b', { original: stored.markups[1], shown: shownB }],
      ]),
      groups: new Map([['g', { original: group, shown: shownGroup }]]),
      calibrations: new Map(),
    }
    const unchanged = restoreStoredRecords(
      stored,
      { setupRevision: 0, markups: [shownA, shownB], groups: [shownGroup], calibrations: [] },
      moved,
      () => false,
    )
    expect(unchanged.markups).toEqual(stored.markups)
    expect(unchanged.groups).toEqual([group])
    const edited = markup('a', 11, 'new')
    const next = restoreStoredRecords(
      stored,
      { setupRevision: 0, markups: [edited, shownB], groups: [shownGroup], calibrations: [] },
      moved,
      () => false,
    )
    expect(next.markups).toEqual([edited, shownB])
    expect(next.groups).toEqual([shownGroup])
  })
})
