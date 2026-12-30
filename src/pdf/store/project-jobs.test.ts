/**
 * Durable jobs and reindexing: a cascade a closed tab left in the journal resumes on the next open
 * over the sheets that have not applied it; a sheet that applied it is left alone; an Undo patch
 * job resumes too; sheets without a readable index are reindexed in the background, and so are the
 * sheets of a condition whose geometry is measured under other settings now.
 */
import { describe, expect, it } from 'vitest'
import { deleteFieldMutation } from '../commands/field-list'
import { editConditionMutation } from '../commands/takeoff'
import { PDF_SCHEMA_VERSION } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { readSheetSummaryData } from './project-index'
import { JOURNAL_SHEET_ID, type JournalJob, journalData, sheetPatch } from './project-journal'
import { memorySetupSource, projectFixture, SHEETS } from './project-test-fixtures'
import { setupOfView } from './project-setup'
import { readSheetRecords } from './project-content'

const zones = (markups: readonly unknown[]) =>
  (markups as PdfMarkup[]).filter((markup) => markup.kind === 'zone').length

async function withJournal(
  jobs: (fixture: Awaited<ReturnType<typeof projectFixture>>) => JournalJob[],
) {
  const fixture = await projectFixture()
  await fixture.storage.saveRecords('project-1', {
    writes: [
      {
        sheetId: JOURNAL_SHEET_ID,
        baseRevision: null,
        records: {
          pdfSchemaVersion: PDF_SCHEMA_VERSION,
          setupRevision: 0,
          markups: [],
          groups: [],
          calibrations: [],
        },
        summary: { setupRevision: 0, data: journalData(jobs(fixture)) },
      },
    ],
  })
  return fixture
}

describe('durable cascade jobs', () => {
  it('a cascade left in the journal resumes on open over the sheets that have not applied it', async () => {
    const fixture = await withJournal((f) => [
      {
        kind: 'cascade',
        id: 'cascade:closed-tab',
        op: { kind: 'deleteField', fieldId: 'phases' },
        setupBefore: f.setup,
        setupRevision: 1,
        remaining: [SHEETS.a, SHEETS.s],
      },
    ])
    // The closed tab stored the new setup (revision 1) and A-101 already (at revision 1).
    const after = structuredClone(fixture.single)
    deleteFieldMutation('phases')(after, fixture.single)
    const a = fixture.storage.stored('project-1', SHEETS.a)!
    const aZones = zones(a.markups)
    await fixture.storage.saveRecords('project-1', {
      writes: [
        {
          sheetId: SHEETS.a,
          baseRevision: a.revision,
          records: {
            pdfSchemaVersion: a.pdfSchemaVersion,
            setupRevision: 1,
            markups: a.markups,
            groups: a.groups,
            calibrations: a.calibrations,
          },
        },
      ],
    })
    const store = fixture.open({ setup: memorySetupSource(setupOfView(after), 1), reindex: false })
    await store.ready
    expect(store.jobs()).toHaveLength(1)
    await store.jobs()[0].finished
    const s = fixture.storage.stored('project-1', SHEETS.s)!
    expect(s.setupRevision).toBe(1)
    expect(zones(s.markups)).toBe(0)
    // A-101 had applied it (its stored revision): left as it was.
    expect(zones(fixture.storage.stored('project-1', SHEETS.a)!.markups)).toBe(aZones)
    expect(store.pendingJobs()).toEqual([])
    expect(fixture.storage.stored('project-1', JOURNAL_SHEET_ID)).toBeUndefined()
    expect(store.isLoaded(SHEETS.s)).toBe(false)
  })

  it('an Undo patch job left in the journal resumes', async () => {
    let patch: ReturnType<typeof sheetPatch> = null
    const fixture = await withJournal((f) => {
      const stored = f.storage.stored('project-1', SHEETS.s)!
      const content = readSheetRecords(stored)
      if (!content.ok) throw new Error('unreadable')
      const without = {
        ...content.content,
        markups: content.content.markups.filter((m) => m.kind !== 'zone'),
      }
      patch = sheetPatch(content.content, without)
      return [
        {
          kind: 'patch',
          id: 'patch:closed-tab',
          sheets: { [SHEETS.s]: [{ patch: patch!, side: 'after' }] },
        },
      ]
    })
    const store = fixture.open({ reindex: false })
    await store.ready
    await store.jobs()[0].finished
    expect(zones(fixture.storage.stored('project-1', SHEETS.s)!.markups)).toBe(0)
    expect(store.pendingJobs()).toEqual([])
  })
})

describe('reindex jobs', () => {
  it('a sheet stored without a readable index is reindexed in the background', async () => {
    const fixture = await projectFixture()
    const stored = fixture.storage.stored('project-1', SHEETS.s)!
    await fixture.storage.saveRecords('project-1', {
      writes: [
        {
          sheetId: SHEETS.s,
          baseRevision: stored.revision,
          records: {
            pdfSchemaVersion: stored.pdfSchemaVersion,
            setupRevision: 0,
            markups: stored.markups,
            groups: stored.groups,
            calibrations: stored.calibrations,
          },
          // An index of an earlier version.
          summary: { setupRevision: 0, data: { kind: 'auxx-sheet-index', version: 1, rows: [] } },
        },
      ],
    })
    const store = fixture.open()
    await store.ready
    expect(store.query.coverage).toMatchObject({ complete: false, uncovered: 1 })
    expect(store.indexJobs()).toHaveLength(1)
    await store.indexJobs()[0].finished
    expect(store.query.coverage).toMatchObject({ complete: true, uncovered: 0, loaded: 0 })
    const summaries = await fixture.storage.summaries('project-1')
    expect(readSheetSummaryData(summaries.find((x) => x.sheetId === SHEETS.s)?.data)).not.toBeNull()
    expect(store.isLoaded(SHEETS.s)).toBe(false)
  })

  it('a condition measured under other settings reindexes its unloaded sheets', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.ready
    await store.load([SHEETS.a])
    expect(store.indexJobs()).toEqual([])
    const edit = editConditionMutation(fixture.slab, {
      values: { quantities: { perimeterFrom: 'total' } },
    })
    expect(store.run(edit).status).toBe('committed')
    const [job] = store.indexJobs()
    expect(job?.progress().total).toBe(1)
    await job.finished
    const summary = readSheetSummaryData(
      (await fixture.storage.summaries('project-1')).find((x) => x.sheetId === SHEETS.s)?.data,
    )!
    expect(Object.values(summary.measures).some((m) => m.basis.startsWith('["total"'))).toBe(true)
  })
})
