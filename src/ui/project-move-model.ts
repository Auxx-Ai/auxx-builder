/**
 * The Move project dialog's model: what a project move takes along (home documents by kind with
 * their size, references only on this device, the PDFs its boards show, the cost books and guides
 * it uses, its sheet files), with no choices to make; the storage check against the target
 * workspace's free space (PP27), the order of the moves (documents, the project, then the sheets,
 * which go up by themselves once it is linked) and the per-document progress with Retry. Pure:
 * `project-move-run.ts` reads the library and acts for the dialog and the agent.
 */

/** Device → workspace (Move to workspace…), Fix… of a mixed workspace project, or between workspaces. */
export type ProjectMoveMode = 'to-workspace' | 'fix' | 'between-workspaces'

/** A library entry as the move reads it (`StoredEntry` / `LibraryEntry`, structurally). */
export interface ProjectMoveEntry {
  id: string
  kind: string
  name: string
  trashed: boolean
  cloud?: { orgId: string; documentId?: string }
  /** The document's own size and the ids of the files it names (sized by `assetBytes`). */
  documentBytes: number
  assetIds: readonly string[]
  /** A board's clips' source documents (`boardSourceDocumentIds`); absent for other kinds. */
  boardSources?: readonly string[]
  /** A project's sheet files (`registerAssetIds`), apart from `assetIds`. */
  sheetFiles?: readonly string[]
  /** An estimate's own cost books; absent for other kinds. */
  costBooks?: readonly string[]
}

/** A project member as the move reads it (`ProjectMember`, structurally). */
export interface ProjectMoveMemberInput {
  documentId: string
  role?: string
}

/** A document the move may take along. */
export interface ProjectMoveDocument {
  id: string
  kind: string
  name: string
  /** Its own size plus the files no other document of the move counted before. */
  bytes: number
}

/** A reference only on this device. `keepsHome`: another project is its home, so it stays a reference. */
export interface ProjectMoveReference extends ProjectMoveDocument {
  keepsHome: boolean
}

export interface ProjectMoveCandidates {
  /** The project's home documents only on this device. */
  homes: readonly ProjectMoveDocument[]
  /** The documents the project only references that are only on this device (they move, PW9). */
  references: readonly ProjectMoveReference[]
  /** PDFs only on this device that the boards above show, outside homes and references (PW10). */
  boardSources: readonly ProjectMoveDocument[]
  /** Cost books and guides the project or its estimates use, only on this device (PW10). */
  used: readonly ProjectMoveDocument[]
  /** The project document itself (the last document to move; absent in Fix…). */
  project: ProjectMoveDocument | null
  /** The project's sheet files, which go up after it is linked (PW5); null in Fix… or with none. */
  sheets: { files: number; bytes: number } | null
  /** References in a workspace other than the target: they cannot move (PW9). */
  otherWorkspace: readonly { id: string; name: string }[]
  /** Why nothing can move (a home in another workspace), or null. */
  refusal: string | null
}

const MOVABLE_KINDS = new Set(['pdf', 'design', 'estimate', 'board'])

/**
 * What a move of project `projectId` to workspace `targetOrgId` may take along. In Fix… (`fix`)
 * the project is already in the target workspace and does not move itself. `assetBytes` sizes a
 * stored file by id (unknown: 0); a file is counted once over the whole move.
 */
export function projectMoveCandidates(input: {
  mode: 'to-workspace' | 'fix'
  projectId: string
  targetOrgId: string | null
  entries: ReadonlyMap<string, ProjectMoveEntry>
  members: readonly ProjectMoveMemberInput[]
  assetBytes: ReadonlyMap<string, number>
  /** Documents another project on this device is the home of (they stay references, PW9). */
  homedElsewhere?: ReadonlySet<string>
  /** The cost books and guides the project names (`projectUsedDocumentIds`, PW10). */
  usedIds?: readonly string[]
}): ProjectMoveCandidates {
  const { entries } = input
  const counted = new Set<string>()
  const sized = (entry: ProjectMoveEntry): ProjectMoveDocument => {
    let bytes = entry.documentBytes
    for (const id of entry.assetIds) {
      if (counted.has(id)) continue
      counted.add(id)
      bytes += input.assetBytes.get(id) ?? 0
    }
    return { id: entry.id, kind: entry.kind, name: entry.name || 'Untitled', bytes }
  }
  const project = entries.get(input.projectId)
  const homes: ProjectMoveDocument[] = []
  const references: ProjectMoveReference[] = []
  const otherWorkspace: { id: string; name: string }[] = []
  const elsewhere: string[] = []
  const taken = new Set<string>([input.projectId])
  const boards: ProjectMoveEntry[] = []
  const estimates: ProjectMoveEntry[] = []
  for (const member of input.members) {
    const entry = entries.get(member.documentId)
    if (!entry || entry.trashed || taken.has(entry.id) || !MOVABLE_KINDS.has(entry.kind)) continue
    const reference = member.role === 'reference'
    if (entry.cloud) {
      if (input.targetOrgId && entry.cloud.orgId !== input.targetOrgId) {
        if (reference) otherWorkspace.push({ id: entry.id, name: entry.name || 'Untitled' })
        else elsewhere.push(entry.name || 'Untitled')
      }
      continue
    }
    taken.add(entry.id)
    if (reference)
      references.push({ ...sized(entry), keepsHome: !!input.homedElsewhere?.has(entry.id) })
    else homes.push(sized(entry))
    if (entry.kind === 'board') boards.push(entry)
    if (entry.kind === 'estimate') estimates.push(entry)
  }
  const boardSources: ProjectMoveDocument[] = []
  for (const board of boards)
    for (const id of board.boardSources ?? []) {
      const pdf = entries.get(id)
      if (!pdf || pdf.kind !== 'pdf' || pdf.trashed || pdf.cloud || taken.has(id)) continue
      taken.add(id)
      boardSources.push(sized(pdf))
    }
  const used: ProjectMoveDocument[] = []
  for (const id of [
    ...(input.usedIds ?? []),
    ...estimates.flatMap((estimate) => estimate.costBooks ?? []),
  ]) {
    const entry = entries.get(id)
    if (!entry || entry.trashed || entry.cloud || taken.has(id)) continue
    taken.add(id)
    used.push(sized(entry))
  }
  const refusal =
    input.mode === 'to-workspace' && elsewhere.length
      ? `This project is the home of ${elsewhere.map((name) => `“${name}”`).join(', ')} in another workspace. Make ${elsewhere.length === 1 ? 'it a reference' : 'them references'} first.`
      : null
  const moved = input.mode === 'to-workspace' && project && !project.cloud ? project : null
  const movedProject = moved && sized(moved)
  let sheetBytes = 0
  for (const id of moved?.sheetFiles ?? []) {
    if (counted.has(id)) continue
    counted.add(id)
    sheetBytes += input.assetBytes.get(id) ?? 0
  }
  return {
    homes,
    references,
    boardSources,
    used,
    project: movedProject,
    sheets: moved?.sheetFiles?.length
      ? { files: new Set(moved.sheetFiles).size, bytes: sheetBytes }
      : null,
    otherWorkspace,
    refusal,
  }
}

/** The documents of `documents` by kind, with their count and total size (What moves). */
export function projectMoveByKind(
  documents: readonly ProjectMoveDocument[],
): { kind: string; count: number; bytes: number }[] {
  const byKind = new Map<string, { kind: string; count: number; bytes: number }>()
  for (const document of documents) {
    const row = byKind.get(document.kind) ?? { kind: document.kind, count: 0, bytes: 0 }
    row.count += 1
    row.bytes += document.bytes
    byKind.set(document.kind, row)
  }
  return [...byKind.values()]
}

/**
 * One move of the run, in order. `adopt`: a reference with no other home, made this project's home
 * before it moves (PW9).
 */
export interface ProjectMoveStep {
  id: string
  kind: string
  name: string
  bytes: number
  adopt?: true
  /** The project document: moves only after every other step is done (L11). */
  last?: true
  /** A cost book or guide in use: the project does not wait for it, and Fix… lists it after (PW10). */
  used?: true
}

/**
 * The moves in order (PW5): the boards' PDFs, then the homes and references with boards after the
 * other documents (their sources first), the project document last. Its sheets are no step: they go
 * up by themselves once it is linked (`sheet-sync-runner.ts`).
 */
export function projectMoveSteps(candidates: ProjectMoveCandidates): ProjectMoveStep[] {
  const documents: ProjectMoveStep[] = [
    ...candidates.homes,
    ...candidates.references.map(({ keepsHome, ...reference }) =>
      keepsHome ? reference : { ...reference, adopt: true as const },
    ),
  ]
  const boardsLast = (step: ProjectMoveStep) => (step.kind === 'board' ? 1 : 0)
  return [
    ...candidates.boardSources,
    ...candidates.used.map((document) => ({ ...document, used: true as const })),
    ...documents.sort((a, b) => boardsLast(a) - boardsLast(b)),
    ...(candidates.project ? [{ ...candidates.project, last: true as const }] : []),
  ]
}

/** The bytes the move adds to the target workspace: the steps and the sheet files that follow. */
export const projectMoveBytes = (
  steps: readonly ProjectMoveStep[],
  sheets?: ProjectMoveCandidates['sheets'],
): number => steps.reduce((sum, step) => sum + step.bytes, sheets?.bytes ?? 0)

/** The target's storage as `CloudDocuments.usage` answers it. */
export interface ProjectMoveUsage {
  totalBytes: number
  limitBytes: number
}

/** The storage check before anything moves (L11, PP27): null when it fits, else the shortfall. */
export function projectMoveStorageShortfall(
  needBytes: number,
  usage: ProjectMoveUsage | null,
): { needBytes: number; freeBytes: number } | null {
  if (!usage || !Number.isFinite(usage.limitBytes)) return null
  const freeBytes = Math.max(0, usage.limitBytes - usage.totalBytes)
  return needBytes > freeBytes ? { needBytes, freeBytes } : null
}

export type ProjectMoveStepState = 'waiting' | 'moving' | 'done' | 'failed'

export interface ProjectMoveProgress {
  states: Readonly<Record<string, ProjectMoveStepState>>
  errors: Readonly<Record<string, string>>
}

/** Every step waiting. */
export const projectMoveStart = (steps: readonly ProjectMoveStep[]): ProjectMoveProgress => ({
  states: Object.fromEntries(steps.map((step) => [step.id, 'waiting' as const])),
  errors: {},
})

/** Whether some step is not done (Retry shows while nothing runs). */
export const projectMoveUnfinished = (
  steps: readonly ProjectMoveStep[],
  progress: ProjectMoveProgress,
): boolean => steps.some((step) => progress.states[step.id] !== 'done')

const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : String(error)

/**
 * Runs the steps not yet done, in order (a first run and Retry alike): `adopt` before the first
 * step that needs it (all such references made homes at once), then `move` per step. A failed
 * step does not stop the others, but the project document (`last`) waits while any other step is
 * not done, so a stopped move leaves a project on this device with some documents moved (L11).
 * `report` gets the progress after every change; resolves to the last one.
 */
export async function runProjectMove(
  steps: readonly ProjectMoveStep[],
  from: ProjectMoveProgress,
  actions: {
    adopt(ids: readonly string[]): Promise<void>
    move(step: ProjectMoveStep): Promise<void>
    report(progress: ProjectMoveProgress): void
  },
): Promise<ProjectMoveProgress> {
  let progress = from
  const set = (id: string, state: ProjectMoveStepState, error?: string) => {
    const errors = { ...progress.errors }
    if (error) errors[id] = error
    else delete errors[id]
    progress = { states: { ...progress.states, [id]: state }, errors }
    actions.report(progress)
  }
  const pending = steps.filter((step) => progress.states[step.id] !== 'done')
  const adopt = pending.filter((step) => step.adopt).map((step) => step.id)
  if (adopt.length) {
    try {
      await actions.adopt(adopt)
    } catch (error) {
      for (const id of adopt) set(id, 'failed', messageOf(error))
    }
  }
  for (const step of pending) {
    if (adopt.includes(step.id) && progress.states[step.id] === 'failed') continue
    if (
      step.last &&
      steps.some((other) => !other.last && !other.used && progress.states[other.id] !== 'done')
    )
      continue
    set(step.id, 'moving')
    try {
      await actions.move(step)
      set(step.id, 'done')
    } catch (error) {
      set(step.id, 'failed', messageOf(error))
    }
  }
  return progress
}

/**
 * The words for a refusal of Move to another workspace (`moveProjectToWorkspace`'s `CloudError`,
 * read structurally: `code` and `body.workspace`).
 */
export function projectMoveErrorText(error: unknown, targetName: string): string {
  const { code, body, message } = (error ?? {}) as {
    code?: unknown
    body?: unknown
    message?: unknown
  }
  const side = (body as { workspace?: unknown } | null)?.workspace
  const where = side === 'source' ? 'this project’s workspace' : targetName
  switch (code) {
    case 'same_workspace':
      return `The project is already in ${targetName}.`
    case 'forbidden':
      return `Only admins and owners of both workspaces can move a project between them; you are not one in ${where}.`
    case 'read_only':
      return `${side === 'source' ? 'This project’s workspace' : targetName} is read-only (its plan lapsed): projects cannot move ${side === 'source' ? 'out of' : 'into'} it.`
    case 'quota_exceeded':
      return `${targetName} has no room for this project’s files. Free some space or add storage, then try again.`
    case 'not_found':
      return 'The project is no longer in its workspace.'
    default:
      return typeof message === 'string' && message ? message : 'The project could not be moved.'
  }
}
