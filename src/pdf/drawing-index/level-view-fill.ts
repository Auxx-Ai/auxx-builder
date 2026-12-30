/**
 * The system Levels field fills itself from the sheets: each view's levels, a typical plan's whole
 * range, and its sheet's discipline, kept in step with the project and the drawing index on any
 * change (a level rejected or restored, a view's list by hand). No step of its own to undo: it is
 * what the drawings and the project say.
 */
import { useEffect, useRef } from 'react'
import type { HistoryMutation } from '../../shell/history/document-history'
import { viewCategoriesMutation, type ViewCategoryInput } from '../commands/view-categories'
import type { PdfDocument } from '../model/document'
import { foldName, type ProjectLevel, type RejectedLevel } from '../../persistence/project-levels'
import { LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import type { DocumentIndex } from './index-view'
import { viewCategoryPlans } from './level-categories'
import type { LevelList } from './level-list'
import type { ViewTagIndex } from './view-tags'

/** What a field's views and choices hold, to tell whether a plan would change them. */
const viewsWord = (views: ViewCategoryInput['views']) =>
  JSON.stringify(
    [...views]
      .map((view) => [
        view.pageId,
        view.box?.minX,
        view.box?.minY,
        view.box?.maxX,
        view.box?.maxY,
        view.name,
        view.names ?? null,
        view.discipline ?? null,
      ])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  )

/**
 * Whether `list` already reads the project's levels (PLV8, PLV18). The list is worked out apart from
 * the project, so just after a Reject or a rename it still names the old level. A fill from it would
 * put that level back in the PDF, the project would drop it again in a new revision, and that revision
 * would restart the list's work: a loop that never ends. So the fill waits for the list to catch up.
 */
export function levelListIsCurrent(
  list: Pick<LevelList, 'levels'>,
  project: {
    levels?: readonly Pick<ProjectLevel, 'name'>[]
    rejectedLevels?: readonly RejectedLevel[]
  },
): boolean {
  const listed = new Set(list.levels.map((level) => foldName(level.name)))
  return (
    (project.levels ?? []).every((level) => listed.has(foldName(level.name))) &&
    !(project.rejectedLevels ?? []).some((level) => listed.has(foldName(level.name)))
  )
}

/**
 * The level plan of `pageIds` for `document`, or null when it has nothing to change: every view holds
 * what the plan says, and every level it names is a choice.
 */
export function levelViewFillInput(
  document: Pick<PdfDocument, 'records'>,
  indexes: readonly DocumentIndex[],
  list: Pick<LevelList, 'levels'>,
  tags: ViewTagIndex,
  pageIds: readonly string[],
): ViewCategoryInput | null {
  const scoped = new Set(pageIds)
  const [input] = viewCategoryPlans(
    [...indexes],
    { tags, levels: list.levels, pageIds: scoped, onlyLevelsInUse: true },
    ['level'],
  )
  const field = document.records.fields?.find((entry) => entry.id === LEVELS_FIELD_ID)
  const held = (field?.byView?.views ?? []).filter((view) => scoped.has(view.pageId))
  if (!input) return null
  const names = new Set((field?.choices ?? []).map((choice) => choice.name))
  if (viewsWord(held) === viewsWord(input.views) && input.values.every((name) => names.has(name)))
    return null
  return input
}

/** Runs the fill on `document` whenever the plan differs, as a saved change with no undo step. */
export function useLevelViewFill(
  document: PdfDocument | null | undefined,
  read: () => { input: ViewCategoryInput; pageIds: readonly string[] } | null,
  run: (mutate: HistoryMutation<PdfDocument>) => void,
  when: readonly unknown[],
): void {
  const latest = useRef({ read, run })
  latest.current = { read, run }
  const fields = document?.records.fields
  useEffect(() => {
    const plan = latest.current.read()
    if (!plan) return
    latest.current.run(viewCategoriesMutation([plan.input], { scopePageIds: plan.pageIds }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document?.documentId, fields, ...when])
}
