/**
 * The eager setup cascades in project mode (durable since `PS-10`): a setup edit that rewrites
 * markups on every sheet, run with **the same command code** as in a single PDF:
 *
 * 1. **Refusals from usage first.** What the command would refuse on a sheet that is not loaded (an
 *    object of the condition, a locked zone whose choice a field edit would rename or remove, owner
 *    decision 5) is answered from the project index before anything runs.
 * 2. **At once on the loaded sheets:** the command runs on the view of every loaded sheet, setup
 *    included, as one history step; the project's setup revision is raised.
 * 3. **The other sheets through a durable background job** (`CascadeJob`, `project-journal.ts`):
 *    the setup is stored first, then the job is written to the project's journal, then the sheets
 *    the index says it reaches (every uncovered one too) are read from storage a batch at a time; on
 *    each, the command runs on a view of that sheet under **the setup before the edit** (three
 *    cascades are deltas: rename, remap, retype) and the result is **written straight to storage**
 *    with its summary. Those sheets are not loaded into the history and not pinned in memory (PS-7
 *    decision 5): the cascade's undo step keeps, per sheet, the compact patch of what it changed
 *    (`ExternalSheetState`), and Undo or Redo writes the patches back in a background job. A closed
 *    tab leaves the job in the journal; the next open resumes it over the sheets whose stored setup
 *    revision is still below the cascade's (PS-7 decision 4).
 *
 * When step 2 refuses because the loaded sheets do not hold what the command names (a zone field
 * that only unloaded sheets use), the job loads the reached sheets first and runs the command
 * once over all of them (a rare case, kept in memory as before). While a job runs, Undo and Redo
 * wait, a second cascade and any setup edit are refused, and edits of the sheets it has still to
 * reach are refused.
 */
import { LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { reconcilePdfDocument } from '../commands/reconcile'
import { deleteConditionMutation, TAKEOFF_MESSAGES } from '../commands/takeoff'
import { ZONE_FIELD_GONE_MESSAGE } from '../commands/zones'
import { deleteCustomColumnsMutation, editCustomColumnMutation } from '../list/commands'
import {
  deleteFieldMutation,
  editFieldMutation,
  fieldEditChangesZoneValue,
} from '../commands/field-list'
import type { HistoryMutation } from '../../shell/history/document-history'
import { clonePdfDocument, newPdfId, type PdfDocument } from '../model/document'
import { isFieldFormula, type PdfField } from '../model/field'
import { pdfCommandRefusal } from '../inspector/run-command'
import { sameJson } from '../../shell/history/document-history'
import { stripSheetRecords } from './project-content'
import type { ExternalSheetState, SheetPatch } from './project-history'
import type { ProjectIndex, ProjectIndexRow } from './project-index'
import { applySheetPatch, type CascadeOp, type JournalJob, sheetPatch } from './project-journal'
import type { ProjectStoreCore } from './project-store'
import { PROJECT_STORE, type ProjectSheetContent, type ProjectSheetSetup } from './project-types'
import type { CascadeJob, CascadeOutcome, SheetStoreCascades } from './types'

/** A cascade's plan: the command, what it refuses from usage, and which sheets it reaches. */
interface CascadePlan {
  mutate: HistoryMutation<PdfDocument>
  /** The refusal the index answers for every sheet, or null. */
  refusal?(index: ProjectIndex, setup: ProjectSheetSetup): string | null
  /** Whether a sheet's index row is one the command changes (its sheet is reached). */
  reaches(row: ProjectIndexRow): boolean
}

/** A cascade asked for while another is still reaching sheets. */
export const CASCADE_BUSY_MESSAGE =
  'A setup change is still reaching other sheets. Try again when it finishes.'

/** A job could not store the setup first (another tab changed the project). */
export const CASCADE_SETUP_MESSAGE =
  'The setup change could not be saved, so it did not reach the sheets that are not open. Resolve the conflict, then try again.'

/** Appended to a sheet write that failed twice in a job: the journal keeps it for the next open. */
const RETRY_NOTE = 'It is tried again when the project next opens.'

/** Refusals a sheet's own run gives when the sheet holds nothing the command names. */
const NOTHING_HERE = new Set([ZONE_FIELD_GONE_MESSAGE])

/** A cascade job as the store keeps it (cancellable). */
export interface ProjectCascadeJob extends CascadeJob {
  cancel(): void
  /** Sheets the command was refused on (each with the message), after it finished. */
  failures(): readonly { sheetId: string; message: string }[]
}

/** The command of an op (the same mutations a single PDF runs). */
export function cascadeMutation(op: CascadeOp): HistoryMutation<PdfDocument> {
  switch (op.kind) {
    case 'deleteCondition':
      return deleteConditionMutation(op.typeId, op.withObjects)
    case 'editCustomColumn':
      return editCustomColumnMutation(op.columnId, op.patch)
    case 'deleteCustomColumns':
      return deleteCustomColumnsMutation(op.columnIds)
    case 'editField':
      return editFieldMutation(op.fieldId, op.patch)
    case 'deleteField':
      return deleteFieldMutation(op.fieldId)
  }
}

/** The command on one sheet under `setup`: its new records, null (unchanged), or a refusal. */
export function cascadeOnSheet(
  core: Pick<ProjectStoreCore, 'sheetViewOf'>,
  setup: ProjectSheetSetup,
  sheetId: string,
  content: ProjectSheetContent,
  mutate: HistoryMutation<PdfDocument>,
  setupRevision: number,
): ProjectSheetContent | null | { refused: string } {
  const view = core.sheetViewOf(setup, sheetId, content)
  const candidate = clonePdfDocument(view)
  try {
    mutate(candidate, view)
    reconcilePdfDocument(view, candidate)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NOTHING_HERE.has(message) ? null : { refused: message }
  }
  const before = [view.records.markups, view.records.groups, view.records.calibrations]
  const after = [
    candidate.records.markups,
    candidate.records.groups,
    candidate.records.calibrations,
  ]
  if (sameJson(before, after) ?? JSON.stringify(before) === JSON.stringify(after)) return null
  return stripSheetRecords(candidate.records, setupRevision)
}

/** The store's cascades in project mode (see the file comment). */
export function projectCascades(core: ProjectStoreCore): SheetStoreCascades {
  /**
   * A job over `targets` a batch at a time (`work` on each batch). `pinned`: each batch is loaded
   * and pinned while `work` runs (`keep`: until the job ends, for one run over all at the end).
   */
  const startJob = (
    targets: readonly string[],
    work: (job: {
      batch: readonly string[]
      cancelled(): boolean
    }) => Promise<{ sheetId: string; message: string }[]>,
    options: {
      pinned?: boolean
      keep?: boolean
      start?: () => Promise<string | null>
      end?: () => void | Promise<void>
    } = {},
  ): ProjectCascadeJob => {
    const { pinned = false, keep = false } = options
    let done = 0
    let cancelled = false
    for (const id of targets) core.busy.add(id)
    const failures: { sheetId: string; message: string }[] = []
    /** Pinned and not yet let go, for `keep`: a batch that failed to load let go of its own. */
    const pinnedNow: string[] = []
    const run = async () => {
      try {
        const refusal = (await options.start?.()) ?? null
        if (refusal) {
          failures.push({ sheetId: '', message: refusal })
          return
        }
        for (let at = 0; at < targets.length && !cancelled; at += PROJECT_STORE.cascadeBatch) {
          const batch = targets.slice(at, at + PROJECT_STORE.cascadeBatch)
          if (pinned) {
            await core.loadPinned(batch)
            if (keep) pinnedNow.push(...batch)
          }
          try {
            if (cancelled) break
            failures.push(...(await work({ batch, cancelled: () => cancelled })))
          } finally {
            if (pinned && !keep) core.release(batch)
            if (!keep) for (const id of batch) core.busy.delete(id)
          }
          done += batch.length
          core.changed()
        }
        if (!cancelled) await options.end?.()
      } catch (error) {
        failures.push({
          sheetId: '',
          message: error instanceof Error ? error.message : String(error),
        })
      } finally {
        if (pinned && keep) core.release(pinnedNow)
        for (const id of targets) core.busy.delete(id)
      }
    }
    const job: ProjectCascadeJob = {
      id: newPdfId(),
      progress: () => ({ done, total: targets.length }),
      cancel: () => {
        cancelled = true
      },
      failures: () => failures,
      finished: Promise.resolve(),
    }
    core.jobs.add(job)
    ;(job as { finished: Promise<void> }).finished = run().finally(() => {
      core.jobs.delete(job)
      core.changed()
    })
    return job
  }

  /**
   * The durable part of a cascade (or its resumption): `op` on the stored records of `targets`
   * under `setupBefore`, written straight to storage; `record` keeps each sheet's patch in the
   * history (a live cascade's undo step), absent for a job resumed in a later session.
   */
  const durableJob = (
    entry: Extract<JournalJob, { kind: 'cascade' }>,
    targets: readonly string[],
    record?: { mergeTag: string },
  ): ProjectCascadeJob => {
    const mutate = cascadeMutation(entry.op)
    let remaining = [...entry.remaining]
    return startJob(
      targets,
      async ({ batch }) => {
        const refused: { sheetId: string; message: string }[] = []
        const states = new Map<string, ExternalSheetState>()
        // Saved, skipped, or refused by the command or the setup: off the journal. A write storage
        // turned down stays on it.
        const done = new Set<string>()
        const attempt = async (ids: readonly string[]) => {
          const stored = await core.readStored(ids)
          const writes: { sheetId: string; content: ProjectSheetContent; baseRevision: string }[] =
            []
          const patches = new Map<string, SheetPatch>()
          for (const sheetId of ids) {
            const found = stored.get(sheetId)
            if (!found || found.content.setupRevision >= entry.setupRevision) {
              done.add(sheetId)
              continue
            }
            const next = cascadeOnSheet(
              core,
              entry.setupBefore,
              sheetId,
              found.content,
              mutate,
              entry.setupRevision,
            )
            if (next === null || 'refused' in next) {
              if (next) refused.push({ sheetId, message: next.refused })
              done.add(sheetId)
              continue
            }
            // Records the setup refuses never save: reported once, not kept for a retry.
            const errors = core.sheetErrors(core.history.currentDocument.setup, sheetId, next)
            if (errors.length) {
              refused.push({ sheetId, message: errors[0]! })
              done.add(sheetId)
              continue
            }
            writes.push({ sheetId, content: next, baseRevision: found.revision })
            const patch = sheetPatch(found.content, next)
            if (patch) patches.set(sheetId, patch)
          }
          const failed: { sheetId: string; message: string }[] = []
          for (const [sheetId, answer] of await core.writeSheets(writes)) {
            if (answer !== 'saved') {
              failed.push({ sheetId, message: answer })
              continue
            }
            done.add(sheetId)
            const patch = patches.get(sheetId)
            if (record && patch)
              states.set(sheetId, {
                patch,
                base: core.history.currentDocument.external?.[sheetId] ?? null,
              })
          }
          return failed
        }
        // A sheet written elsewhere meanwhile is tried once more on a fresh read; still failing,
        // it stays in the journal and the next open resumes it.
        const failed = await attempt(batch)
        const again = failed.length ? await attempt(failed.map((item) => item.sheetId)) : []
        for (const item of again)
          refused.push({ sheetId: item.sheetId, message: `${item.message} ${RETRY_NOTE}` })
        if (record && states.size) core.commitExternal(states, { mergeTag: record.mergeTag })
        remaining = remaining.filter((id) => !done.has(id))
        await core.journal.put({ ...entry, remaining })
        return refused
      },
      {
        async start() {
          if (record) {
            if (!(await core.flushSetup())) return CASCADE_SETUP_MESSAGE
            await core.journal.put({ ...entry, remaining })
          }
          return null
        },
        end: () => core.journal.prune(),
      },
    )
  }

  const cascade = (op: CascadeOp, plan: CascadePlan, nested = false): CascadeOutcome => {
    // One cascade at a time: a second one would apply its change over a half-done first.
    if (core.jobs.size && !nested) return { status: 'refused', message: CASCADE_BUSY_MESSAGE }
    const doc = core.history.currentDocument
    const index = core.index()
    // A refusal from usage needs every sheet indexed: load the uncovered ones first.
    const uncovered = index.uncovered().filter((id) => !core.isLoaded(id))
    if (plan.refusal && uncovered.length && !nested) {
      let failure: string | null = null
      const job = startJob(uncovered, async () => [], {
        pinned: true,
        keep: true,
        end: () => {
          const outcome = cascade(op, plan, true)
          if (outcome.status === 'refused') failure = outcome.message
        },
      })
      const failures = job.failures
      job.failures = () =>
        failure ? [...failures(), { sheetId: '', message: failure }] : failures()
      return { status: 'running', job }
    }
    const refusal = plan.refusal?.(index, doc.setup)
    if (refusal) return { status: 'refused', message: refusal }
    // The sheets the command reaches (every uncovered one too).
    const reached = new Set(index.uncovered())
    for (const row of index.rows()) if (plan.reaches(row)) reached.add(row.sheetId)
    const register = core.register()
    const ranked = [...reached]
      .filter((id) => register.sheet(id))
      .sort((a, b) => register.rank(a) - register.rank(b))
    const targets = ranked.filter((id) => !core.isLoaded(id))

    const mergeTag = `cascade:${newPdfId()}`
    const setupBefore = doc.setup
    const first = core.run(plan.mutate, { mergeTag, raiseSetupRevision: true, cascade: true })
    if (first.status === 'rejected' || first.status === 'stale') {
      const message = pdfCommandRefusal(first) ?? 'The edit was refused.'
      if (!targets.length || !NOTHING_HERE.has(message)) return { status: 'refused', message }
      // The loaded sheets do not hold what it names: load what it reaches, then run it once.
      let failure: string | null = null
      const job = startJob(targets, async () => [], {
        pinned: true,
        keep: true,
        end: () => {
          const result = core.run(plan.mutate, {
            mergeTag,
            raiseSetupRevision: true,
            cascade: true,
          })
          if (result.status === 'rejected' || result.status === 'stale')
            failure = pdfCommandRefusal(result) ?? message
        },
      })
      const failures = job.failures
      job.failures = () =>
        failure ? [...failures(), { sheetId: '', message: failure }] : failures()
      return { status: 'running', job }
    }
    if (!targets.length)
      return first.status === 'committed' ? { status: 'done' } : { status: 'no-change' }
    const entry: Extract<JournalJob, { kind: 'cascade' }> = {
      kind: 'cascade',
      id: mergeTag,
      op,
      setupBefore,
      setupRevision: core.history.currentDocument.setupRevision,
      // The loaded ones too: they have the change once a flush stores them.
      remaining: ranked,
    }
    return { status: 'running', job: durableJob(entry, targets, { mergeTag }) }
  }

  // ── Usage refusals ──
  /**
   * Owner decision 5: a locked zone on a covered sheet whose value of field `fieldId` an edit by
   * `patch` would rename or remove refuses the edit, as the category cascades did (on the loaded
   * sheets the command refuses it itself).
   */
  const lockedZones = (
    index: ProjectIndex,
    setup: ProjectSheetSetup,
    fieldId: string,
    patch: Partial<Omit<PdfField, 'id'>>,
  ) => {
    const field = setup.records.fields?.find((entry) => entry.id === fieldId)
    if (!field) return null
    return index.rows().some((row) => {
      const held = row.locked ? row.zone?.zoneFields?.[fieldId] : undefined
      return held !== undefined && fieldEditChangesZoneValue(field, patch, held)
    })
      ? LOCKED_MARKUP_MESSAGE
      : null
  }

  /** The plan of an op (refusals and reach from the index). */
  const planOf = (op: CascadeOp): CascadePlan => {
    const mutate = cascadeMutation(op)
    switch (op.kind) {
      case 'deleteCondition':
        return {
          mutate,
          refusal: (index) =>
            !op.withObjects && index.rows().some((row) => row.typeId === op.typeId)
              ? TAKEOFF_MESSAGES.inUse
              : null,
          reaches: (row) => op.withObjects && row.typeId === op.typeId,
        }
      case 'editCustomColumn':
        return { mutate, reaches: (row) => !!row.columns?.includes(op.columnId) }
      case 'deleteCustomColumns':
        return { mutate, reaches: (row) => !!row.columns?.some((id) => op.columnIds.includes(id)) }
      case 'editField':
        // takeoff-fields.md F2: the sheets holding a value of the field (by hand, items, edges,
        // zones); a locked zone whose value it would change refuses it (decision 5).
        return {
          mutate,
          refusal: (index, setup) => lockedZones(index, setup, op.fieldId, op.patch),
          // A rename rewrites zones' formulas that name the field (F24), whatever fields they give.
          reaches: (row) =>
            !!row.fields?.includes(op.fieldId) ||
            (op.patch.name !== undefined &&
              Object.values(row.zone?.zoneFields ?? {}).some(isFieldFormula)),
        }
      case 'deleteField':
        // Deleting a field takes its zones with it, locked ones too, as deleting a set did.
        return { mutate, reaches: (row) => !!row.fields?.includes(op.fieldId) }
    }
  }
  const run = (op: CascadeOp) => cascade(op, planOf(op))

  // ── Resuming and patching (the store calls these) ──
  core.resume = (entry) => {
    if (entry.kind === 'cascade') {
      const register = core.register()
      const targets = entry.remaining.filter((id) => register.sheet(id) && !core.isLoaded(id))
      return durableJob(entry, targets)
    }
    return patchJob(entry)
  }
  const patchJob = (entry: Extract<JournalJob, { kind: 'patch' }>): ProjectCascadeJob => {
    const ids = Object.keys(entry.sheets)
    let left: Record<string, (typeof entry.sheets)[string]> = { ...entry.sheets }
    return startJob(
      ids,
      async ({ batch }) => {
        const refused: { sheetId: string; message: string }[] = []
        const edited = new Map<string, ProjectSheetContent>()
        const toRead = batch.filter((id) => {
          const own = core.history.currentDocument.sheets[id]
          if (!own) return true
          let content = own
          for (const step of entry.sheets[id]) {
            const applied = applySheetPatch(content, step.patch, step.side)
            content = applied.content
            for (const markupId of applied.conflicts)
              refused.push({ sheetId: id, message: `${markupId} changed since; left as it is.` })
          }
          edited.set(id, content)
          return false
        })
        if (edited.size) core.applyEdited(edited)
        // Written or patched in memory: off the journal. A failed write stays on it.
        const done = new Set(batch.filter((id) => !toRead.includes(id)))
        const conflicts = new Map<string, { sheetId: string; message: string }[]>()
        const attempt = async (ids: readonly string[]) => {
          const stored = await core.readStored(ids)
          const writes: { sheetId: string; content: ProjectSheetContent; baseRevision: string }[] =
            []
          for (const id of ids) {
            const found = stored.get(id)
            if (!found) {
              done.add(id)
              continue
            }
            let content = found.content
            const notes: { sheetId: string; message: string }[] = []
            for (const step of entry.sheets[id]) {
              const applied = applySheetPatch(content, step.patch, step.side)
              content = applied.content
              for (const markupId of applied.conflicts)
                notes.push({ sheetId: id, message: `${markupId} changed since; left as it is.` })
            }
            conflicts.set(id, notes)
            const errors = core.sheetErrors(core.history.currentDocument.setup, id, content)
            if (errors.length) {
              refused.push({ sheetId: id, message: errors[0]! })
              done.add(id)
              continue
            }
            writes.push({ sheetId: id, content, baseRevision: found.revision })
          }
          const failed: { sheetId: string; message: string }[] = []
          for (const [sheetId, answer] of await core.writeSheets(writes))
            if (answer !== 'saved') failed.push({ sheetId, message: answer })
            else done.add(sheetId)
          return failed
        }
        // A sheet written elsewhere meanwhile is tried once more on a fresh read; still failing,
        // it stays in the journal and the next open resumes it.
        const failed = await attempt(toRead)
        const again = failed.length ? await attempt(failed.map((item) => item.sheetId)) : []
        for (const id of toRead) if (done.has(id)) refused.push(...(conflicts.get(id) ?? []))
        for (const item of again)
          refused.push({ sheetId: item.sheetId, message: `${item.message} ${RETRY_NOTE}` })
        const next = { ...left }
        for (const id of done) delete next[id]
        left = next
        await core.journal.put({ ...entry, sheets: left })
        return refused
      },
      {
        async start() {
          await core.journal.put(entry)
          return null
        },
        end: () => core.journal.prune(),
      },
    )
  }
  core.patch = (sheets) =>
    patchJob({ kind: 'patch', id: `patch:${newPdfId()}`, sheets: Object.fromEntries(sheets) })

  return {
    deleteCondition: (typeId, withObjects = false) =>
      run({ kind: 'deleteCondition', typeId, withObjects }),
    editCustomColumn: (columnId, patch) => run({ kind: 'editCustomColumn', columnId, patch }),
    deleteCustomColumns: (columnIds) => run({ kind: 'deleteCustomColumns', columnIds }),
    editField: (fieldId, patch) => run({ kind: 'editField', fieldId, patch }),
    deleteField: (fieldId) => run({ kind: 'deleteField', fieldId }),
  }
}
