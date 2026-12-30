/**
 * One edit result for every agent edit: what `commitPlan` (the PDF's and the Estimator's) and the
 * automation tools that commit through the host themselves (`takeoff_beams`, `model_takeoff`,
 * `copy_takeoff`) answer around the tool's own result:
 *
 * - `changed`: something was (or, with `dryRun`, would be) changed;
 * - `dryRun`: previewed and checked, nothing committed;
 * - `created`, `updated`, `deleted`: the ids per record kind (a markup by its kind: `polygon`,
 *   `length`; other records by their collection: `measurementTypes`, `lines`). A dry run's
 *   `created` ids are the preview's: the commit mints its own;
 * - `notes`: what the user would be told (skips, an ended tool, the tool's own notes), always a
 *   list;
 * - `owner`: where the write landed, by `AT-1`'s one owner rule
 *   (`src/shell/document-owner-rule.ts`): `{ where, setId }`, `where: 'set'` with the project's id
 *   for a project's Sheets tab or a project write, `'pdf'` for a PDF's own records, `'document'`
 *   for an estimate, cost book or design (`setId: null`);
 * - `undoScope`: how to undo it (`{ scope, undo, step }`: the history it is a step of, the tool
 *   that undoes it and the step's name), null when nothing was committed.
 *
 * The tool's own fields stay as they were, except that its own `notes` are kept first in the
 * list and its own `owner` wins (it is the more specific). `changes` (the counts per kind) stays
 * beside the ids. Change counts carry their ids unlisted (`withChangeIds`), so every place that
 * already answers `changes` answers the same JSON.
 */
import type { AgentChangeCounts } from './types'

/** Record ids per kind. */
export type AgentEditIds = Record<string, string[]>

/** The ids of a change, per bucket (as `AgentChangeCounts` counts them). */
export interface AgentChangeIds {
  created: AgentEditIds
  changed: AgentEditIds
  deleted: AgentEditIds
}

/**
 * Where an edit landed (C6): the echo every agent write answers, the shape of
 * `src/shell/document-owner-rule.ts`' `WriteOwner` (`pdfWriteOwner`, `projectWrite`).
 */
export interface AgentEditOwner {
  where: 'set' | 'pdf' | 'document'
  setId: string | null
}

/** The owner of an edit of a document that belongs to no project's files (estimate, book, design). */
export const DOCUMENT_WRITE_OWNER: AgentEditOwner = Object.freeze({
  where: 'document',
  setId: null,
})

/** How an edit is undone (C7): its history, the tool that undoes it and the step's name. */
export interface AgentUndoScope {
  /** `undo { scope }`: `document`, the open document's history; `project`, a project's; `board`, a */
  scope: 'document' | 'project' | 'board'
  /** The tool that undoes it. */
  undo: string
  /** The undo step's name, as the app's Undo shows it. */
  step: string
}

/** The fields every agent edit answers (C7). */
export interface AgentEditEnvelope {
  changed: boolean
  dryRun: boolean
  created: AgentEditIds
  updated: AgentEditIds
  deleted: AgentEditIds
  notes: string[]
  owner: AgentEditOwner | null
  undoScope: AgentUndoScope | null
}

const IDS = Symbol('agentChangeIds')

/** `counts` carrying `ids` unlisted (not in its JSON, not compared by tests of `changes`). */
export function withChangeIds<C extends AgentChangeCounts>(counts: C, ids: AgentChangeIds): C {
  Object.defineProperty(counts, IDS, { value: ids, enumerable: false, configurable: true })
  return counts
}

/** The ids a change count carries (`withChangeIds`), or none. */
export function changeIdsOf(counts: AgentChangeCounts | undefined | null): AgentChangeIds | null {
  return counts ? ((counts as unknown as Record<symbol, AgentChangeIds>)[IDS] ?? null) : null
}

/** An empty id record per bucket, with `push` adding an id under a kind. */
export function changeIdsCollector(): AgentChangeIds & {
  push(bucket: keyof AgentChangeIds, kind: string, id: string): void
} {
  const ids: AgentChangeIds = { created: {}, changed: {}, deleted: {} }
  return Object.assign(ids, {
    push(bucket: keyof AgentChangeIds, kind: string, id: string) {
      const list = ids[bucket][kind] ?? []
      list.push(id)
      ids[bucket][kind] = list
    },
  })
}

const asNotes = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((note): note is string => typeof note === 'string') : []

/** What an edit came to, as `editEnvelope` reads it. */
export interface AgentEditOutcomeFields {
  changed: boolean
  dryRun?: boolean
  changes?: AgentChangeCounts | null
  /** The undo step's name; absent or null: nothing was committed. */
  step?: string | null
  /** The history the step is in (default `document`) and the tool undoing it (default `undo`). */
  scope?: AgentUndoScope['scope']
  undo?: string
  owner?: AgentEditOwner | null
  notes?: readonly string[]
}

/** The envelope of an edit (C7). */
export function editEnvelope(outcome: AgentEditOutcomeFields): AgentEditEnvelope {
  const ids = outcome.changed ? changeIdsOf(outcome.changes) : null
  const committed = outcome.changed && !outcome.dryRun && !!outcome.step
  return {
    changed: outcome.changed,
    dryRun: !!outcome.dryRun,
    created: ids?.created ?? {},
    updated: ids?.changed ?? {},
    deleted: ids?.deleted ?? {},
    notes: [...(outcome.notes ?? [])],
    owner: outcome.owner ?? null,
    undoScope: committed
      ? {
          scope: outcome.scope ?? 'document',
          undo: outcome.undo ?? 'undo',
          step: outcome.step!,
        }
      : null,
  }
}

/**
 * `result` (a tool's answer) with `envelope`'s fields: the result's own `notes` first, then the
 * envelope's; the result's own `owner` when it has one; the rest the envelope's.
 */
export function withEditEnvelope(
  result: Record<string, unknown>,
  envelope: AgentEditEnvelope,
): Record<string, unknown> {
  const own = asNotes(result.notes)
  const notes = [...own, ...envelope.notes.filter((note) => !own.includes(note))]
  return {
    ...result,
    changed: envelope.changed,
    dryRun: envelope.dryRun,
    created: envelope.created,
    updated: envelope.updated,
    deleted: envelope.deleted,
    notes,
    owner: (result.owner as AgentEditOwner | undefined) ?? envelope.owner,
    undoScope: envelope.undoScope,
  }
}
