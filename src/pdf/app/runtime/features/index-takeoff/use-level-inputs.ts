/**
 * The Levels group's inputs, at the root's place of `userAspects`: the aspects, the view's center,
 * the project's index, and the level fill of what is drawn on a sheet (PLV5, PLV7), with its
 * dependency list as it was.
 */
import { type RefObject, useMemo } from 'react'
import { levelListOfProject } from '../../../../drawing-index/level-list'
import {
  levelListIsCurrent,
  levelViewFillInput,
  useLevelViewFill,
} from '../../../../drawing-index/level-view-fill'
import { readViewTags } from '../../../../drawing-index/view-tags'
import { linkViewAt } from '../../../../links/targets'
import { aspectListFor } from '../../../../settings/drawing-tags'
import { useDrawingTags } from '../../../../settings/use-drawing-tags'
import type { IndexData, PdfDocument, SheetStores } from './root-types'

/** Saved, never on the undo stack (the level fill). */
const SAVED_WITHOUT_UNDO = Object.freeze({ undoable: false as const })

export interface LevelInputsInput {
  activeStack: Parameters<typeof linkViewAt>[0] | null | undefined
  activePresentation:
    | { pageId?: string | null; camera: Parameters<typeof linkViewAt>[2] }
    | null
    | undefined
  activeDocument: PdfDocument | null
  latestDocument: RefObject<PdfDocument | null>
  indexData: IndexData
  activeId: string | null
  sheetStores: SheetStores
}

export function useLevelInputs(input: LevelInputsInput) {
  const { activeStack, activePresentation, activeDocument, latestDocument, indexData } = input
  const { activeId, sheetStores } = input
  // Levels and grids navigation: the Levels group after Snap, ⌥↑ / ⌥↓, match lines followed,
  // `goto_view`; each jump on Back's stack (`links.jump`).
  const userAspects = useDrawingTags()
  const levelAspects = useMemo(() => aspectListFor(userAspects), [userAspects])
  const levelCenter = useMemo(
    () =>
      activeStack && activePresentation?.pageId
        ? (linkViewAt(activeStack, activePresentation.pageId, activePresentation.camera)
            ?.centerMm ?? null)
        : null,
    [activeStack, activePresentation?.pageId, activePresentation?.camera],
  )
  // The whole project's index, whatever the Drawing index panel's scope shows (In view, On page).
  const levelIndexes = indexData.navigation ?? indexData.documents
  // PLV5, PLV7: what is drawn on a sheet takes its level, from the index and the project.
  useLevelViewFill(
    activeDocument,
    () => {
      const document = latestDocument.current
      if (!document || !indexData.documents.length) return null
      const list =
        indexData.levels === undefined
          ? indexData.set && levelListOfProject(indexData.documents, indexData.set, levelAspects)
          : indexData.levels?.list
      if (!list || (indexData.set && !levelListIsCurrent(list, indexData.set))) return null
      const pageIds = document.pages.map((page) => page.id)
      const input = levelViewFillInput(
        document,
        indexData.documents,
        list,
        readViewTags(indexData.documents, {
          findings: indexData.findings,
          register: indexData.set?.sheets,
          members: indexData.set?.members,
          aspects: levelAspects,
          levels: list.levels,
          levelShifts: indexData.set?.levelShifts,
        }),
        pageIds,
      )
      return input && { input, pageIds }
    },
    (mutate) => {
      if (activeId) sheetStores.run(activeId, mutate, SAVED_WITHOUT_UNDO)
    },
    // The dependency list kept as in pdf-app.tsx.
    [indexData.documents, indexData.findings, indexData.set?.revisionId, indexData.levels],
  )
  return { userAspects, levelAspects, levelCenter, levelIndexes }
}
