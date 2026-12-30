/**
 * What an agent changed in a local document while no window had it open (headless document tools):
 * the agent step log of every headless burst since the person last looked, and a copy of the
 * document as it was stored before the first of those steps, so that "Changed by an agent while
 * closed" and Restore to before work for local documents as the cloud's attributed revisions do for
 * organization documents.
 *
 * Kept beside the document in the body store (`PdfBodyStore.readAgentChanges`), never in its body,
 * so neither whole-revision sync nor a backup carries it; deleted with the document. One record per
 * document, written by the in-app runner (`src/agent/local/runner.ts`) after each saved step and
 * cleared by the person's side once they have seen or restored it.
 */

/** Raised when the record's shape changes; an unknown version is read as none. */
export const AGENT_CHANGES_VERSION = 1

/** Adjustable policy: the newest steps kept per document (the copy before them is always kept). */
export const AGENT_CHANGES_STEPS_KEPT = 500

/** Adjustable policy: the newest bursts kept per document. */
export const AGENT_CHANGES_BURSTS_KEPT = 50

/** One step of the log, as the headless runner records it (`HeadlessStep`). */
export interface AgentChangeStep {
  /** From 1 within the record, in the order the edits ran. */
  index: number
  at: string
  tool: string
  label: string
  input: string
  changes: unknown
  /** The live operations of the edit (estimates); empty for a kind without a live spec. */
  operations: readonly unknown[]
}

/** One headless run of the document: opened for an agent, edited, closed when idle. */
export interface AgentChangeBurst {
  startedAt: string
  /** Null while the run is still open. */
  endedAt: string | null
  /** Who edited ("Claude"). */
  author: string
  /** The record's steps it made, first and last (`index`); equal when it made one. */
  firstStep: number
  lastStep: number
  /** The revision its last saved step stored. */
  revisionId: string | null
}

export interface AgentChanges {
  version: typeof AGENT_CHANGES_VERSION
  documentId: string
  kind: string
  /**
   * The document as stored before the agent's first step of this record (Restore to before): its
   * revision and its saved body, whole.
   */
  before: { revisionId: string | null; body: unknown }
  steps: AgentChangeStep[]
  bursts: AgentChangeBurst[]
  /** The steps left out by `AGENT_CHANGES_STEPS_KEPT` (the copy before them is still kept). */
  droppedSteps: number
}

/** `value` as a record, or null when it is not one this build reads. */
export function readAgentChangesValue(value: unknown): AgentChanges | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<AgentChanges>
  if (record.version !== AGENT_CHANGES_VERSION) return null
  if (typeof record.documentId !== 'string' || typeof record.kind !== 'string') return null
  if (!Array.isArray(record.steps) || !Array.isArray(record.bursts)) return null
  if (!record.before || typeof record.before !== 'object') return null
  return { ...record, droppedSteps: record.droppedSteps ?? 0 } as AgentChanges
}

/** What one saved step (or several, saved together) adds to the record. */
export interface AgentChangesUpdate {
  documentId: string
  kind: string
  /** The burst the steps belong to: when it started and who edits. */
  burst: { startedAt: string; author: string }
  steps: readonly Omit<AgentChangeStep, 'index'>[]
  /** The revision the save stored. */
  revisionId: string | null
  /**
   * The stored document before the burst's first step, read only when the record is new (a later
   * burst keeps the copy before the first step since the person last looked).
   */
  before: () => { revisionId: string | null; body: unknown }
}

/** `existing` with `update`'s steps appended to its burst (opened when new). */
export function appendAgentChanges(
  existing: AgentChanges | null,
  update: AgentChangesUpdate,
): AgentChanges {
  const record: AgentChanges = existing
    ? {
        ...existing,
        steps: [...existing.steps],
        bursts: existing.bursts.map((burst) => ({ ...burst })),
      }
    : {
        version: AGENT_CHANGES_VERSION,
        documentId: update.documentId,
        kind: update.kind,
        before: update.before(),
        steps: [],
        bursts: [],
        droppedSteps: 0,
      }
  let next = (record.steps.at(-1)?.index ?? record.droppedSteps) + 1
  const first = next
  for (const step of update.steps) record.steps.push({ ...step, index: next++ })
  const last = next - 1
  let burst = record.bursts.find((candidate) => candidate.startedAt === update.burst.startedAt)
  if (!burst) {
    burst = {
      startedAt: update.burst.startedAt,
      endedAt: null,
      author: update.burst.author,
      firstStep: first,
      lastStep: last,
      revisionId: update.revisionId,
    }
    record.bursts.push(burst)
  } else if (update.steps.length) {
    burst.lastStep = last
  }
  if (update.steps.length) burst.revisionId = update.revisionId
  if (record.steps.length > AGENT_CHANGES_STEPS_KEPT) {
    const drop = record.steps.length - AGENT_CHANGES_STEPS_KEPT
    record.steps = record.steps.slice(drop)
    record.droppedSteps += drop
  }
  if (record.bursts.length > AGENT_CHANGES_BURSTS_KEPT)
    record.bursts = record.bursts.slice(-AGENT_CHANGES_BURSTS_KEPT)
  return record
}

/** `existing` with the burst that started at `startedAt` ended at `endedAt`. */
export function endAgentBurst(
  existing: AgentChanges,
  startedAt: string,
  endedAt: string,
): AgentChanges {
  return {
    ...existing,
    bursts: existing.bursts.map((burst) =>
      burst.startedAt === startedAt && burst.endedAt === null ? { ...burst, endedAt } : burst,
    ),
  }
}
