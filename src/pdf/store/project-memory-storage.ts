/**
 * A `ProjectSheetStorage` in memory: the contract of `project-sheet-storage.ts` (batch envelope
 * checks, compare-and-swap per sheet, summaries written with their records) with nothing kept
 * beyond the object. For the project store's tests and for a session-only project (no persistent
 * storage); the platforms implement the same contract.
 */
import {
  newSheetRevision,
  type ProjectSheetStorage,
  type SheetRecords,
  type SheetSaveAnswer,
  type SheetSummary,
  sheetRecordsBatchErrors,
  storedSheetRecords,
  storedSheetSummary,
} from '../../persistence/project-sheet-storage'

/** The memory storage, with what a test reads of it. */
export interface MemorySheetStorage extends ProjectSheetStorage {
  /** The stored records of a sheet, as stored. */
  stored(projectId: string, sheetId: string): SheetRecords | undefined
  /** How many `saveRecords` and `getRecords` calls it answered. */
  readonly calls: { saves: number; reads: number }
  /** Makes the next calls reject with `message` (null: work again). */
  fail(message: string | null): void
}

/** A new, empty memory storage. */
export function memorySheetStorage(): MemorySheetStorage {
  const files = new Map<string, Map<string, Blob>>()
  const records = new Map<string, Map<string, SheetRecords>>()
  const summaries = new Map<string, Map<string, SheetSummary>>()
  const calls = { saves: 0, reads: 0 }
  let failure: string | null = null
  const of = <T>(map: Map<string, Map<string, T>>, projectId: string) => {
    let inner = map.get(projectId)
    if (!inner) map.set(projectId, (inner = new Map()))
    return inner
  }
  const check = () => {
    if (failure) throw new Error(failure)
  }
  return {
    ready: Promise.resolve(),
    available: 'session',
    async putSheetFile(projectId, sha256, file) {
      check()
      of(files, projectId).set(sha256, file)
    },
    async getSheetFile(projectId, sha256) {
      check()
      return files.get(projectId)?.get(sha256) ?? null
    },
    async missingSheetFiles(projectId, sha256s) {
      check()
      const held = files.get(projectId)
      return sha256s.filter((sha) => !held?.has(sha))
    },
    async releaseSheetFiles() {
      return []
    },
    async getRecords(projectId, sheetIds) {
      check()
      calls.reads++
      const held = records.get(projectId)
      const out = new Map<string, SheetRecords>()
      for (const id of sheetIds) {
        const found = held?.get(id)
        if (found) out.set(id, structuredClone(found))
      }
      return out
    },
    async sheetIds(projectId) {
      check()
      return [...(records.get(projectId)?.keys() ?? [])]
    },
    async saveRecords(projectId, batch) {
      check()
      calls.saves++
      const errors = sheetRecordsBatchErrors(batch)
      if (errors.length) throw new Error(errors.join(' '))
      const held = of(records, projectId)
      const sums = of(summaries, projectId)
      const answers: SheetSaveAnswer[] = []
      const now = new Date().toISOString()
      for (const write of batch.writes) {
        const current = held.get(write.sheetId)?.revision ?? null
        if (current !== write.baseRevision) {
          answers.push({ sheetId: write.sheetId, status: 'conflict', revision: current })
          continue
        }
        const revision = newSheetRevision()
        held.set(write.sheetId, structuredClone(storedSheetRecords(write, revision, now)))
        const summary = storedSheetSummary(write, revision)
        if (summary) sums.set(write.sheetId, structuredClone(summary))
        else sums.delete(write.sheetId)
        answers.push({ sheetId: write.sheetId, status: 'saved', revision })
      }
      for (const deletion of batch.deletes ?? []) {
        const current = held.get(deletion.sheetId)?.revision ?? null
        if (current !== deletion.baseRevision) {
          answers.push({ sheetId: deletion.sheetId, status: 'conflict', revision: current })
          continue
        }
        held.delete(deletion.sheetId)
        sums.delete(deletion.sheetId)
        answers.push({ sheetId: deletion.sheetId, status: 'saved', revision: null })
      }
      return answers
    },
    async summaries(projectId) {
      check()
      return [...(summaries.get(projectId)?.values() ?? [])].map((summary) =>
        structuredClone(summary),
      )
    },
    async projectIds() {
      return [...new Set([...records.keys(), ...summaries.keys()])]
    },
    async deleteProject(projectId) {
      records.delete(projectId)
      summaries.delete(projectId)
      files.delete(projectId)
    },
    stored: (projectId, sheetId) => records.get(projectId)?.get(sheetId),
    calls,
    fail(message) {
      failure = message
    },
  }
}
