/**
 * The project store's cascades: refusals answered from usage for every sheet; the loaded sheets at
 * once and the others through a job with progress, with the same command code, one undo step; the
 * result the same as the command on one PDF holding every sheet.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { deleteConditionMutation, TAKEOFF_MESSAGES } from '../commands/takeoff'
import { deleteFieldMutation } from '../commands/field-list'
import type { PdfMarkup } from '../model/markup'
import { validatePdfDocument } from '../model/validation'
import {
  memorySetupSource,
  type ProjectFixture,
  projectFixture,
  SHEETS,
} from './project-test-fixtures'
import { deleteLayersMutation } from '../commands/layers'
import { CASCADE_BUSY_MESSAGE } from './project-cascades'
import { PROJECT_VIEW_MESSAGES } from './project-store'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { CascadeOutcome } from './types'

const running = (outcome: CascadeOutcome) => {
  if (outcome.status !== 'running') throw new Error(`Expected a job, got ${outcome.status}`)
  return outcome.job
}

async function withA() {
  const fixture = await projectFixture()
  const store = fixture.open()
  await store.ready
  await store.load([SHEETS.a])
  return { ...fixture, store }
}

describe('project cascades: refusals from usage', () => {
  it('refuses what an unloaded sheet holds, before anything runs', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.ready
    const before = store.version
    const field = store.viewOf().records.fields!.find((entry) => entry.id === 'phases')!
    // The locked zone "Phase 1" is on S-201, which is not loaded (owner decision 5).
    const without = field.choices!.filter((choice) => choice.name !== 'Phase 1')
    expect(store.cascades.editField('phases', { choices: without })).toEqual({
      status: 'refused',
      message: LOCKED_MARKUP_MESSAGE,
    })
    const renamed = field.choices!.map((choice) =>
      choice.name === 'Phase 1' ? { ...choice, name: 'Phase 9' } : choice,
    )
    expect(store.cascades.editField('phases', { choices: renamed })).toEqual({
      status: 'refused',
      message: LOCKED_MARKUP_MESSAGE,
    })
    // Made edges-only, the field would take the locked zone's value off it.
    expect(store.cascades.editField('phases', { appliesTo: 'edges' })).toEqual({
      status: 'refused',
      message: LOCKED_MARKUP_MESSAGE,
    })
    expect(store.cascades.deleteCondition(fixture.slab, false)).toEqual({
      status: 'refused',
      message: TAKEOFF_MESSAGES.inUse,
    })
    expect(store.version).toBe(before)
    expect(store.canUndo).toBe(false)
  })
})

describe('project cascades: loaded sheets at once, the others through a job', () => {
  it('deletes a zone set everywhere as one undo step, as on one PDF; unloaded sheets stay unloaded', async () => {
    const { store, single, storage } = await withA()
    const job = running(store.cascades.deleteField('phases'))
    // At once: the setup and A-101.
    expect((store.viewOf().records.fields ?? []).map((field) => field.id)).not.toContain('phases')
    expect(store.viewOf().records.markups.some((m) => m.kind === 'zone')).toBe(false)
    expect(job.progress()).toEqual({ done: 0, total: 1 })
    expect(store.jobs()).toHaveLength(1)
    await job.finished
    expect(job.progress()).toEqual({ done: 1, total: 1 })
    expect(store.jobs()).toEqual([])
    // S-201 was written straight to storage: not loaded, not pinned, not dirty.
    expect(store.isLoaded(SHEETS.s)).toBe(false)
    expect(store.dirty().sheets).toEqual([SHEETS.a])
    const s201 = storage.stored('project-1', SHEETS.s)!
    expect(s201.setupRevision).toBe(1)
    expect(s201.markups.some((m) => (m as PdfMarkup).kind === 'zone')).toBe(false)
    // The setup was stored before the sheet; the journal waits for A-101 (loaded) to be stored.
    expect(store.setupSource.writes.at(-1)!.setupRevision).toBe(1)
    expect(store.pendingJobs()).toMatchObject([{ kind: 'cascade', remaining: [SHEETS.a] }])
    await store.flush()
    expect(store.pendingJobs()).toEqual([])
    expect(storage.stored('project-1', 'auxx-cascade-journal')).toBeUndefined()
    expect(store.query.zones()).toEqual([])
    const history = new PdfHistory(single)
    runPdfCommand(history, deleteFieldMutation('phases'))
    await store.load([SHEETS.s])
    expect(store.viewOf().records.markups).toEqual(history.currentDocument.records.markups)
    // One step: Undo brings back the set and both sheets' zones (S-201's through a patch job).
    expect(store.undo()).toBe(true)
    expect(store.jobs()).toHaveLength(1)
    await store.jobs()[0].finished
    expect((store.viewOf().records.fields ?? []).map((field) => field.id)).toContain('phases')
    expect(store.viewOf().records.markups.filter((m) => m.kind === 'zone')).toHaveLength(2)
    expect(
      storage
        .stored('project-1', SHEETS.s)!
        .markups.filter((m) => (m as PdfMarkup).kind === 'zone'),
    ).toHaveLength(1)
    expect(store.canUndo).toBe(false)
    // Redo writes it again.
    expect(store.redo()).toBe(true)
    await store.jobs()[0]?.finished
    expect(
      storage.stored('project-1', SHEETS.s)!.markups.some((m) => (m as PdfMarkup).kind === 'zone'),
    ).toBe(false)
  })

  it('Undo of a cascade over sheets nobody loaded patches storage only', async () => {
    const { store, storage } = await withA()
    await running(store.cascades.deleteField('phases')).finished
    expect(store.undo()).toBe(true)
    await store.jobs()[0].finished
    expect(store.isLoaded(SHEETS.s)).toBe(false)
    expect(
      storage
        .stored('project-1', SHEETS.s)!
        .markups.filter((m) => (m as PdfMarkup).kind === 'zone'),
    ).toHaveLength(1)
    expect(store.query.zones({ setId: 'phases' })).toHaveLength(2)
  })

  it('deletes a condition with its objects on every sheet; the setup revision is raised', async () => {
    const { store, single, slab, storage } = await withA()
    const job = running(store.cascades.deleteCondition(slab, true))
    await job.finished
    const history = new PdfHistory(single)
    runPdfCommand(history, deleteConditionMutation(slab, true))
    expect(store.query.usage({ kind: 'condition', id: slab }).markupIds).toEqual([])
    expect(store.setupSource.writes.at(-1)!.setupRevision).toBe(1)
    expect(storage.stored('project-1', SHEETS.s)!.setupRevision).toBe(1)
    const flushed = await store.flush()
    expect(flushed.setup).toBe('clean')
    await store.load([SHEETS.s])
    expect(store.viewOf().records.markups).toEqual(history.currentDocument.records.markups)
  })

  it('renames a choice only an unloaded sheet holds: the job writes it, as on one PDF', async () => {
    const { store, single } = await withA()
    const field = store.viewOf().records.fields!.find((entry) => entry.id === 'phases')!
    const choices = field.choices!.map((choice) =>
      choice.name === 'East' ? { ...choice, name: 'West' } : choice,
    )
    const job = running(store.cascades.editField('phases', { choices }))
    await job.finished
    await store.load([SHEETS.s])
    const markup = store
      .viewOf()
      .records.markups.find(
        (m) => m.pageId === 'page-2' && m.kind !== 'zone' && 'fields' in m && m.fields,
      ) as (PdfMarkup & { fields: Record<string, string> }) | undefined
    expect(markup?.fields).toEqual({ phases: 'West' })
    expect(
      store.query.usage({ kind: 'categoryValue', setId: 'phases', name: 'East' }).markupIds,
    ).toEqual([])
    expect(validatePdfDocument(store.viewOf())).toEqual([])
    expect(single.records.markups.length).toBe(store.viewOf().records.markups.length)
  })

  it('done at once when every reached sheet is loaded; no change when nothing changes', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.load([SHEETS.a, SHEETS.s, SHEETS.m])
    expect(store.cascades.editField('phases', { appliesTo: 'objects' })).toEqual({
      status: 'no-change',
    })
    expect(store.cascades.deleteField('phases')).toEqual({ status: 'done' })
    expect(store.jobs()).toEqual([])
  })

  it('a refusal for another reason refuses at once, without loading anything', async () => {
    const { store } = await withA()
    // The last count condition (its object is on S-201, not loaded) cannot go.
    const outcome = store.cascades.deleteCondition('default-measure-count', true)
    expect(outcome.status).toBe('refused')
    expect(store.jobs()).toEqual([])
    expect(store.isLoaded(SHEETS.s)).toBe(false)
  })

  it('while a job runs: Undo waits, a second cascade, setup edits and edits of its sheets are refused', async () => {
    const { store, slab } = await withA()
    const job = running(store.cascades.deleteField('phases'))
    expect(store.canUndo).toBe(false)
    expect(store.undo()).toBe(false)
    expect(store.cascades.deleteCondition(slab, true)).toEqual({
      status: 'refused',
      message: CASCADE_BUSY_MESSAGE,
    })
    expect(store.run(deleteLayersMutation(['hidden-layer']))).toEqual({
      status: 'rejected',
      errors: [PROJECT_VIEW_MESSAGES.busy],
    })
    // The job stores the setup itself, before any sheet; a flush meanwhile never writes a sheet
    // before that setup.
    const flushed = await store.flush()
    expect(flushed.setup === 'waiting' ? flushed.saved : []).toEqual([])
    expect(store.setupSource.writes.length).toBeGreaterThan(0)
    await job.finished
    expect(store.canUndo).toBe(true)
    expect((await store.flush()).setup).toBe('clean')
    expect(store.undo()).toBe(true)
    await store.jobs()[0]?.finished
    expect((store.viewOf().records.fields ?? []).map((field) => field.id)).toContain('phases')
  })

  it('loads uncovered sheets before answering a refusal from usage', async () => {
    const fixture = await projectFixture()
    const stored = fixture.storage.stored('project-1', SHEETS.s)!
    // S-201 stored without a summary: the index cannot see its count.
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
        },
      ],
    })
    const store = fixture.open()
    await store.ready
    const job = running(store.cascades.deleteCondition('default-measure-count', false))
    await job.finished
    expect((job as unknown as { failures(): { message: string }[] }).failures()).toEqual([
      { sheetId: '', message: TAKEOFF_MESSAGES.inUse },
    ])
    expect(store.canUndo).toBe(false)
  })
})

/** The fixture's storage, but S-201's next `times` writes answer a conflict (another tab). */
function conflictingOnS(storage: ProjectFixture['storage'], times: number) {
  let left = times
  const saveRecords: ProjectSheetStorage['saveRecords'] = async (projectId, batch) => {
    if (left <= 0 || !batch.writes.some((write) => write.sheetId === SHEETS.s))
      return storage.saveRecords(projectId, batch)
    left--
    const answers = await storage.saveRecords(projectId, {
      ...batch,
      writes: batch.writes.filter((write) => write.sheetId !== SHEETS.s),
    })
    const revision = storage.stored(projectId, SHEETS.s)?.revision ?? null
    return [...answers, { sheetId: SHEETS.s, status: 'conflict', revision }]
  }
  const wrapped: ProjectSheetStorage & { conflicts(next: number): void } = Object.assign(
    Object.create(storage) as ProjectSheetStorage,
    {
      saveRecords,
      conflicts: (next: number) => {
        left = next
      },
    },
  )
  return wrapped
}

const failuresOf = (job: unknown) =>
  (job as { failures(): { sheetId: string; message: string }[] }).failures()

const STILL_FAILING =
  'Sheet S-201 changed elsewhere; it was not updated. It is tried again when the project next opens.'

describe('project cascades: a sheet write that fails is not lost', () => {
  it('a write conflict is retried in the job on a fresh read', async () => {
    const fixture = await projectFixture()
    const store = fixture.open({ storage: conflictingOnS(fixture.storage, 1) })
    await store.load([SHEETS.a])
    const job = running(store.cascades.deleteCondition(fixture.slab, true))
    await job.finished
    expect(failuresOf(job)).toEqual([])
    expect(fixture.storage.stored('project-1', SHEETS.s)!.setupRevision).toBe(1)
    expect(store.pendingJobs()).toMatchObject([{ kind: 'cascade', remaining: [SHEETS.a] }])
    await store.flush()
    expect(store.pendingJobs()).toEqual([])
  })

  it('a sheet that keeps failing stays in the journal; the next open resumes it', async () => {
    const fixture = await projectFixture()
    const store = fixture.open({ storage: conflictingOnS(fixture.storage, 2) })
    await store.load([SHEETS.a])
    const job = running(store.cascades.deleteCondition(fixture.slab, true))
    await job.finished
    expect(failuresOf(job)).toEqual([{ sheetId: SHEETS.s, message: STILL_FAILING }])
    expect(fixture.storage.stored('project-1', SHEETS.s)!.setupRevision).toBe(0)
    await store.flush()
    expect(store.pendingJobs()).toMatchObject([{ kind: 'cascade', remaining: [SHEETS.s] }])
    // The next open: the stored setup (revision 1); the journal resumes over S-201.
    const { setup, setupRevision } = store.setupSource.writes.at(-1)!
    const next = fixture.open({ setup: memorySetupSource(setup, setupRevision), reindex: false })
    await next.ready
    await next.jobs()[0].finished
    expect(fixture.storage.stored('project-1', SHEETS.s)!.setupRevision).toBe(1)
    expect(next.query.usage({ kind: 'condition', id: fixture.slab }).markupIds).toEqual([])
    expect(next.pendingJobs()).toEqual([])
  })

  it('Undo retries a patch write that conflicts, and keeps one that keeps failing', async () => {
    const fixture = await projectFixture()
    const zonesOnS = () =>
      fixture.storage
        .stored('project-1', SHEETS.s)!
        .markups.filter((m) => (m as PdfMarkup).kind === 'zone').length
    const storage = conflictingOnS(fixture.storage, 0)
    const store = fixture.open({ storage })
    await store.load([SHEETS.a])
    await running(store.cascades.deleteField('phases')).finished
    expect(zonesOnS()).toBe(0)
    // Undo: S-201's write conflicts once, then is saved on a fresh read.
    storage.conflicts(1)
    expect(store.undo()).toBe(true)
    let job = store.jobs()[0]
    await job.finished
    expect(failuresOf(job)).toEqual([])
    expect(zonesOnS()).toBe(1)
    expect(store.pendingJobs().filter((item) => item.kind === 'patch')).toEqual([])
    // Redo: it keeps conflicting, so the patch job stays in the journal for the next open.
    storage.conflicts(2)
    expect(store.redo()).toBe(true)
    job = store.jobs()[0]
    await job.finished
    expect(failuresOf(job)).toEqual([{ sheetId: SHEETS.s, message: STILL_FAILING }])
    expect(zonesOnS()).toBe(1)
    expect(store.pendingJobs()).toMatchObject([{ kind: 'patch', sheets: { [SHEETS.s]: [{}] } }])
  })
})
