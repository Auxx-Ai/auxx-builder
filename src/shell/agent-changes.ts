/**
 * "Changed by an agent while closed", shared by the Builder, the PDF app and the Estimator: what
 * the band shows, read from a source (`AgentChangesSource`) so the same band serves a cloud
 * document (the room's step log and its attributed revisions, `src/ui/cloud-agent-changes.ts`) and
 * a local one (HL-6's record beside the document in the library, `localAgentChangesSource`). Pure:
 * no React, no cloud, no library code; each source is a small adapter the app (or the merge) wires.
 *
 * Dismissing is remembered per document and change (`rememberDismissed`): the band does not come
 * back for the same changes, and does for newer ones.
 */

/** One step of the band's list. */
export interface AgentChangeStepView {
  key: string
  /** ISO 8601. */
  at: string
  tool: string
  label: string
  /** The input, shortened (the row's tooltip). */
  input: string
  /** The edits the step counted (`changes.total`), or null when it did not say. */
  changes: number | null
  /** The connection that made it ("Claude"). */
  client: string
}

/** What the band shows for one document. */
export interface AgentChangesView {
  /** The document's slot in the dismissal memory (`cloud:<id>`, `local:<id>`). */
  documentKey: string
  /** The newest change it shows: dismissing remembers it. */
  changeKey: string
  clients: string[]
  /** Oldest first. */
  steps: AgentChangeStepView[]
  /** "revision 4" for a cloud document; null for a local one. */
  revisionText: string | null
}

/** Where the band reads the changes and restores; one per shown document. */
export interface AgentChangesSource {
  /** Changes when the shown document changes (the band reads again). */
  id: string
  read(): Promise<AgentChangesView | null>
  /** Restore to before; absent when the person may not (a viewer). */
  restore?(): Promise<void>
  /** Called when the person dismisses the band (a local source forgets its record). */
  dismissed?(): Promise<void>
}

const changeCount = (changes: unknown): number | null => {
  const total = (changes as { total?: unknown } | null)?.total
  return typeof total === 'number' && Number.isFinite(total) ? total : null
}

const unique = (values: readonly string[]) => [...new Set(values.filter(Boolean))]

/** The shape of a cloud document's changes (`AgentChangesWhileClosed` of `src/cloud/types.ts`). */
export interface CloudAgentChangesLike {
  bursts: readonly {
    id: string
    client: string
    revision: number | null
    steps: readonly {
      step: number
      at: string
      tool: string
      label: string
      input: string
      changes: unknown
      status: string
    }[]
  }[]
  revision: number
}

/** The band of a cloud document's changes: the saved steps of the bursts, oldest first. */
export function cloudAgentChangesView(
  documentId: string,
  changes: CloudAgentChangesLike,
): AgentChangesView | null {
  const steps = changes.bursts
    .flatMap((burst) =>
      burst.steps
        .filter((step) => step.status === 'saved')
        .map((step) => ({ step, client: burst.client })),
    )
    .sort((a, b) => a.step.step - b.step.step)
  if (!steps.length) return null
  const newest = Math.max(...changes.bursts.map((burst) => burst.revision ?? 0))
  return {
    documentKey: `cloud:${documentId}`,
    changeKey: `revision:${newest}`,
    clients: unique(changes.bursts.map((burst) => burst.client)),
    steps: steps.map(({ step, client }) => ({
      key: String(step.step),
      at: step.at,
      tool: step.tool,
      label: step.label,
      input: step.input,
      changes: changeCount(step.changes),
      client,
    })),
    revisionText: `revision ${changes.revision}`,
  }
}

/**
 * The shape of a local document's record (`AgentChanges` of HL-6's
 * `src/persistence/agent-changes.ts`, on `feat/headless-hl-6`), as far as the band reads it.
 */
export interface LocalAgentChangesLike {
  documentId: string
  before: { revisionId: string | null; body: unknown }
  steps: readonly {
    index: number
    at: string
    tool: string
    label: string
    input: string
    changes: unknown
  }[]
  bursts: readonly { author: string; firstStep: number; lastStep: number }[]
}

/** The band of a local document's record: its steps, each with its burst's author. */
export function localAgentChangesView(record: LocalAgentChangesLike): AgentChangesView | null {
  if (!record.steps.length) return null
  const authorOf = (index: number) =>
    record.bursts.find((burst) => index >= burst.firstStep && index <= burst.lastStep)?.author ??
    record.bursts.at(-1)?.author ??
    ''
  const steps = [...record.steps].sort((a, b) => a.index - b.index)
  return {
    documentKey: `local:${record.documentId}`,
    changeKey: `step:${steps.at(-1)!.index}`,
    clients: unique(record.bursts.map((burst) => burst.author)),
    steps: steps.map((step) => ({
      key: String(step.index),
      at: step.at,
      tool: step.tool,
      label: step.label,
      input: step.input,
      changes: changeCount(step.changes),
      client: authorOf(step.index),
    })),
    revisionText: null,
  }
}

/**
 * What the app lends for a local document (HL-6's library): `LibraryStore.readAgentChanges(id)`,
 * the kind's save path for the copy before the burst (after the app has taken the document over),
 * and `LibraryStore.clearAgentChanges(id)`.
 */
export interface LocalAgentChangesAdapter {
  documentId: string
  read(): Promise<LocalAgentChangesLike | null>
  /** Saves `before.body` as the document's next revision; the app shows it after. */
  restoreBody(before: LocalAgentChangesLike['before']): Promise<void>
  clear(): Promise<void>
}

/**
 * A local document's source: Restore to before saves the copy kept before the burst and forgets the
 * record; dismissing forgets it too (it was seen), as HL-6 expects of the person's side.
 */
export function localAgentChangesSource(adapter: LocalAgentChangesAdapter): AgentChangesSource {
  return {
    id: `local:${adapter.documentId}`,
    async read() {
      const record = await adapter.read()
      return record ? localAgentChangesView(record) : null
    },
    async restore() {
      const record = await adapter.read()
      if (!record) throw new Error('There is nothing to restore.')
      await adapter.restoreBody(record.before)
      await adapter.clear()
    },
    async dismissed() {
      await adapter.clear()
    },
  }
}

// Dismissal memory ------------------------------------------------------------------------------

/** The browser key of the dismissal memory: `{ [documentKey]: changeKey }`. */
export const AGENT_CHANGES_DISMISSED_STORAGE_KEY = 'auxx.agent-changes.dismissed'

/** Adjustable policy: the documents remembered (the oldest forgotten first). */
export const AGENT_CHANGES_DISMISSED_KEPT = 200

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

const defaultStorage = (): KeyValueStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readDismissed(storage: KeyValueStorage | null): Record<string, string> {
  try {
    const value = JSON.parse(storage?.getItem(AGENT_CHANGES_DISMISSED_STORAGE_KEY) ?? '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

/** Whether the person dismissed exactly these changes of the document. */
export function isDismissed(
  view: Pick<AgentChangesView, 'documentKey' | 'changeKey'>,
  storage: KeyValueStorage | null = defaultStorage(),
): boolean {
  return readDismissed(storage)[view.documentKey] === view.changeKey
}

/** Remembers that the person dismissed these changes (newer ones show again). */
export function rememberDismissed(
  view: Pick<AgentChangesView, 'documentKey' | 'changeKey'>,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  const entries = Object.entries(readDismissed(storage)).filter(([key]) => key !== view.documentKey)
  entries.push([view.documentKey, view.changeKey])
  try {
    storage?.setItem(
      AGENT_CHANGES_DISMISSED_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries.slice(-AGENT_CHANGES_DISMISSED_KEPT))),
    )
  } catch {
    // Storage full or blocked: the band comes back on the next open.
  }
}

/** The band's summary line after its title: "Claude · 2 edits · revision 4". */
export function agentChangesSummary(view: AgentChangesView): string {
  const count = view.steps.length
  return [
    view.clients.join(', ') || 'An agent',
    `${count} edit${count === 1 ? '' : 's'}`,
    view.revisionText,
  ]
    .filter(Boolean)
    .join(' · ')
}
