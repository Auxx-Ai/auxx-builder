/**
 * Apply of the Revision links dialog as one undo step: the sheet fixes are a register step of the
 * project's sheets store, and the Levels tab's edits, which live on the project document, follow
 * that step. Undo and Redo of it put them back and forward (`onRegisterStep`), so the store's
 * history holds one step whatever the dialog had pending. A later change of other levels stays
 * (`movedLevelFields`). UI-free.
 */
import type { ProjectDocument } from '../../../persistence/project-document'
import type { ProjectSheetStore, RegisterStepResult } from '../../store/project-store'
import { commitRevisionLinkFixes, type RevisionLinkFix } from './link-fixes'
import { applyLevelEdits, type LevelEdit } from './revision-links-levels-tab'

/** The parts of the project the Levels tab edits. */
type LevelFields = Pick<ProjectDocument, 'levels' | 'levelShifts' | 'levelsNotSame'>

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** `now` with the change `from` → `to` made by key; entries nobody here changed stay as `now`'s. */
function movedList<T>(
  now: readonly T[] | undefined,
  from: readonly T[] | undefined,
  to: readonly T[] | undefined,
  key: (item: T) => string,
): T[] {
  const before = new Map((from ?? []).map((item) => [key(item), item]))
  const after = new Map((to ?? []).map((item) => [key(item), item]))
  const changed = (id: string) => !sameJson(before.get(id), after.get(id))
  const kept = (now ?? []).flatMap((item) => {
    const id = key(item)
    if (!changed(id)) return [item]
    const target = after.get(id)
    return target ? [target] : []
  })
  const held = new Set((now ?? []).map(key))
  return [...kept, ...(to ?? []).filter((item) => changed(key(item)) && !held.has(key(item)))]
}

/** `project` with the level change `from` → `to` applied (the step's Undo or Redo), or itself. */
export function movedLevelFields<P extends LevelFields>(
  project: P,
  from: LevelFields,
  to: LevelFields,
): P {
  const levels = movedList(project.levels, from.levels, to.levels, (level) => level.id)
  const levelShifts = movedList(
    project.levelShifts,
    from.levelShifts,
    to.levelShifts,
    (rule) => rule.id,
  )
  const levelsNotSame = movedList(
    project.levelsNotSame,
    from.levelsNotSame,
    to.levelsNotSame,
    (pair) => JSON.stringify(pair),
  )
  if (
    sameJson(levels, project.levels ?? []) &&
    sameJson(levelShifts, project.levelShifts ?? []) &&
    sameJson(levelsNotSame, project.levelsNotSame ?? [])
  )
    return project
  const { levels: _levels, levelShifts: _shifts, levelsNotSame: _pairs, ...rest } = project
  return {
    ...rest,
    ...(levels.length ? { levels } : {}),
    ...(levelShifts.length ? { levelShifts } : {}),
    ...(levelsNotSame.length ? { levelsNotSame } : {}),
  } as P
}

export interface RevisionLinksCommitDeps {
  store: Pick<
    ProjectSheetStore,
    'registerState' | 'commitRegisterStep' | 'onRegisterStep' | 'flush' | 'undo'
  >
  /** The open project, its register the store's. */
  project: ProjectDocument
  /** Applies `change` to the project document as it is stored now; the refusal, or null. */
  editLevels(change: (project: ProjectDocument) => ProjectDocument): Promise<string | null>
}

/**
 * Writes the dialog's fixes and level edits as one undo step of `store`, or a refusal with nothing
 * changed. The store is told of a step's Undo and Redo for as long as it lives; the follower of a
 * step no longer on the history just never hears of it.
 */
export async function commitRevisionLinks(
  deps: RevisionLinksCommitDeps,
  fixes: readonly RevisionLinkFix[],
  levelEdits: readonly LevelEdit[],
): Promise<RegisterStepResult> {
  const { store, project, editLevels } = deps
  const edited = applyLevelEdits(project, levelEdits)
  if (typeof edited === 'string') return { status: 'refused', message: edited }
  const levelsChange = edited !== project
  const result = await commitRevisionLinkFixes(store, project, fixes, { alwaysStep: levelsChange })
  if (result.status !== 'committed' || !levelsChange) return result

  // The store saved its register first, then the levels go on the revision it stored.
  const stepped = store.registerState()
  await store.flush().catch(() => null)
  let refusal: string | null = null
  const saved = await editLevels((current) => {
    const next = applyLevelEdits(current, levelEdits)
    if (typeof next !== 'string') return next
    refusal = next
    return current
  })
  const failed = refusal ?? saved
  if (failed) {
    store.undo()
    return { status: 'refused', message: failed }
  }

  let queue: Promise<unknown> = Promise.resolve()
  const follow = (from: LevelFields, to: LevelFields) => {
    queue = queue
      .then(() => store.flush())
      .catch(() => null)
      .then(() => editLevels((current) => movedLevelFields(current, from, to)))
  }
  store.onRegisterStep((change) => {
    if (change.kind === 'undo' && change.before === stepped) follow(edited, project)
    if (change.kind === 'redo' && change.after === stepped) follow(project, edited)
  })
  return result
}
