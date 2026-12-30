/**
 * Count items: the picked points of the one selected count, item mode, and their commands (Space
 * turn, Turn all, Split items, Move to condition, Split by mark, Join counts, Reset values,
 * Continue count), with the grip clicks that pick points and holes and Add leader's run. Bound on
 * the command port; the picks' derivations are plain functions the hook (`use-count-items.ts`)
 * calls where the root computed them.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { toast } from '../../../../../ui/components/sonner'
import {
  type PdfCountPointTarget,
  resetCountItemValuesMutation,
  turnCountPointsMutation,
  turnWholeCountMutation,
} from '../../../../commands/count-points'
import {
  countJoinRefusal,
  countMoveRefusal,
  countSplitByMarkRefusal,
  countSplitRefusal,
  joinCountsMutation,
  moveCountItemsMutation,
  splitCountByMarkMutation,
  splitCountItemsMutation,
} from '../../../../commands/count-split'
import { deleteLeaderMutation, takesLeaders } from '../../../../commands/leaders'
import { LOCKED_MARKUP_MESSAGE } from '../../../../commands/markups'
import { leaderGripTarget, type MarkupGripKey } from '../../../../edit/grips'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import {
  countItemModeStays,
  countResetValuesReason,
  countSpaceTurn,
  type PdfCountItemMode,
} from '../../../../interaction/count-items'
import { pdfSelectionStore } from '../../../../interaction/selection'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import { createPdfChainMeasureTool } from '../../../../tools/measure/chain'
import { createPdfCountTool } from '../../../../tools/measure/count'
import { pdfAddLeaderTool } from '../../../../tools/text'
import { refuseOr } from '../../../app-helpers'
import { definePdfAppFeature } from '../feature'
import { toolCommandsOf } from './tools-sessions'

/** The selected points of the one selected count (Delete removes them). */
export interface PdfCountPicks {
  markupId: string
  indexes: number[]
}

/** The selected holes of the one selected area, by loop (HF15). */
export interface PdfHolePicks {
  markupId: string
  loops: number[]
}

type Update<T> = T | ((current: T) => T)

export interface CountItemsDeps {
  activeDocument: PdfDocument | null | undefined
  activePresentationId: string | null
  countPoints: PdfCountPicks | null
  /** Computed later in the root (`useCountItemPicks`): getters. */
  readonly selectedCountPoints: number[] | null
  readonly countItemsOpen: PdfCountItemMode | null
  countMoveRequest: PdfCountPointTarget | null
  setCountMoveRequest: (request: PdfCountPointTarget | null) => void
  setCountPoints: (next: Update<PdfCountPicks | null>) => void
  setCountItemMode: (mode: PdfCountItemMode | null) => void
  setHolePicks: (next: Update<PdfHolePicks | null>) => void
  selectedIds: readonly string[]
  selectedMarkupList: () => PdfMarkup[]
  runCommand: PdfRunCommand
  /** The selection reasons of this render (`selectionReasons`). */
  turnAllReason: string | null
  continueCountReason: string | null
}

export interface CountItemCommands {
  /**
   * A Space tap (CI1, CI3, CI5): the picked items of a count, else the item under the cursor, turn
   * by 90° each, Shift the other way. Never a whole count; silent with nothing to turn.
   */
  turnSelection(shift: boolean, hovered: PdfCountPointTarget | null): void
  /** Turn all (CI4): every item of the one selected Rectangular count. */
  turnAll(): void
  /** Leaves picks and item mode for `ids`, the counts a Split, Move or Join leaves selected. */
  selectCountsMade(ids: readonly string[]): void
  /** Split items: the new count ends up selected, out of item mode. */
  splitCountItems(): void
  /** Move to condition: the picked items, once a Count condition is chosen. */
  moveCountItems(): void
  moveCountItemsTo(typeId: string): void
  /** Split by mark: every count it leaves ends up selected. */
  splitCountByMark(): void
  /** Join counts (CI13): the first selected count takes the others, and stays selected. */
  joinCounts(): void
  /** Reset values: the picked items, one undo step. */
  resetItemValues(): void
  /** Continue count: the Count tool on the selected count, its new points added to it. */
  continueCount(): void
  /** Enter on one selected count: Continue count. Item mode keeps Enter out of its picks. */
  continueCountOnEnter(): boolean
  /** Add leader (L6): its short run on the one selected text box or callout, which stays selected. */
  startAddLeader(): void
  /** A grip clicked without a drag: a count point (select it; ⇧ adds), a polylength's `+`. */
  gripClick(markup: PdfMarkup, key: MarkupGripKey, pointer: { shiftKey: boolean }): void
}

declare module '../../core' {
  interface PdfAppCommands extends CountItemCommands {}
}

/** The count points only stay selected while their count is the one selected markup. */
export const selectedCountPointsOf = (
  countPoints: PdfCountPicks | null,
  selectedIds: readonly string[],
): number[] | null =>
  countPoints && selectedIds.length === 1 && selectedIds[0] === countPoints.markupId
    ? countPoints.indexes
    : null

/** Item mode lasts while its count is the one selected markup, in its tab, in the Select tool. */
export const countItemsOpenOf = (
  countItemMode: PdfCountItemMode | null,
  now: {
    presentationId: string | null
    selectedIds: readonly string[]
    activeDocument: PdfDocument | null | undefined
    /** P12: `tool === 'select' && !toolHost.toolId && !modifyState.session`. */
    selectTool: boolean
  },
): PdfCountItemMode | null =>
  countItemMode &&
  countItemModeStays(countItemMode, {
    presentationId: now.presentationId,
    selectedIds: now.selectedIds,
    markup: now.activeDocument?.records.markups.find((m) => m.id === countItemMode.markupId),
    selectTool: now.selectTool,
  })
    ? countItemMode
    : null

export const countItemsFeature = definePdfAppFeature<
  CountItemsDeps,
  CountItemCommands & FeatureInstance
>('tools-sessions.count-items', ({ runtime, deps }) => {
  const { startHostedTool } = toolCommandsOf(runtime)
  const refused = (refusal: string | null) => {
    refuseOr(refusal)
  }
  const selectCountsMade = (ids: readonly string[]) => {
    const { setCountPoints, setCountItemMode, activePresentationId } = deps()
    setCountPoints(null)
    setCountItemMode(null)
    if (activePresentationId) pdfSelectionStore(activePresentationId).select([...ids])
  }
  /** Runs `mutation` (made with `made` filled by its callback) and selects what it made. */
  const runAndSelect = (mutation: Parameters<PdfRunCommand>[0], made: () => readonly string[]) => {
    const refusal = deps().runCommand(mutation)
    refused(refusal)
    if (!refusal) selectCountsMade(made())
  }
  const continueCount = () => {
    const { selectedMarkupList, continueCountReason } = deps()
    const [count, ...others] = selectedMarkupList()
    if (continueCountReason || !count || others.length)
      return void toast.error(continueCountReason ?? 'Select one count.')
    const tool = createPdfCountTool({ continueId: count.id })
    startHostedTool(tool)
  }
  const commands: CountItemCommands = {
    turnSelection(shift, hovered) {
      const { activeDocument, countPoints, selectedCountPoints, runCommand } = deps()
      if (!activeDocument) return
      const picked =
        countPoints && selectedCountPoints?.length
          ? { markupId: countPoints.markupId, indexes: selectedCountPoints }
          : null
      const turn = countSpaceTurn(activeDocument, picked, hovered)
      if (turn.kind === 'refused') return void toast.error(turn.message)
      if (turn.kind === 'turn')
        refused(
          runCommand(turnCountPointsMutation(turn.target, shift ? -Math.PI / 2 : Math.PI / 2)),
        )
    },
    turnAll() {
      const { selectedMarkupList, turnAllReason, runCommand } = deps()
      const [count] = selectedMarkupList()
      if (turnAllReason || !count) return void toast.error(turnAllReason ?? '')
      refused(runCommand(turnWholeCountMutation(count.id, Math.PI / 2)))
    },
    selectCountsMade,
    splitCountItems() {
      const { selectedMarkupList, selectedCountPoints, countPoints } = deps()
      const reason = countSplitRefusal(selectedMarkupList(), selectedCountPoints)
      if (reason || !countPoints) return void toast.error(reason ?? '')
      let made: string[] = []
      const mutation = splitCountItemsMutation(
        { markupId: countPoints.markupId, indexes: selectedCountPoints ?? [] },
        { onSplit: (id) => (made = [id]) },
      )
      runAndSelect(mutation, () => made)
    },
    moveCountItems() {
      const { activeDocument, selectedMarkupList, selectedCountPoints, countPoints } = deps()
      if (!activeDocument) return
      const reason = countMoveRefusal(activeDocument, selectedMarkupList(), selectedCountPoints)
      if (reason || !countPoints) return void toast.error(reason ?? '')
      const { markupId } = countPoints
      deps().setCountMoveRequest({ markupId, indexes: selectedCountPoints ?? [] })
    },
    moveCountItemsTo(typeId) {
      const { countMoveRequest, setCountMoveRequest } = deps()
      if (!countMoveRequest) return
      setCountMoveRequest(null)
      let moved: string[] = []
      const mutation = moveCountItemsMutation(countMoveRequest, typeId, {
        onMoved: (id) => (moved = [id]),
      })
      runAndSelect(mutation, () => moved)
    },
    splitCountByMark() {
      const { selectedMarkupList } = deps()
      const [count] = selectedMarkupList()
      const reason = countSplitByMarkRefusal(selectedMarkupList())
      if (reason || !count) return void toast.error(reason ?? '')
      let made: string[] = []
      const mutation = splitCountByMarkMutation(count.id, { onSplit: (ids) => (made = ids) })
      runAndSelect(mutation, () => made)
    },
    joinCounts() {
      const { activeDocument, selectedIds } = deps()
      if (!activeDocument) return
      const reason = countJoinRefusal(activeDocument, selectedIds)
      if (reason) return void toast.error(reason)
      let made: string[] = []
      const mutation = joinCountsMutation(selectedIds, { onJoined: (id) => (made = [id]) })
      runAndSelect(mutation, () => made)
    },
    resetItemValues() {
      const { selectedMarkupList, selectedCountPoints, countPoints, runCommand } = deps()
      const reason = countResetValuesReason(selectedMarkupList(), selectedCountPoints)
      if (reason || !countPoints) return void toast.error(reason ?? '')
      refused(
        runCommand(
          resetCountItemValuesMutation({
            markupId: countPoints.markupId,
            indexes: selectedCountPoints ?? [],
          }),
        ),
      )
    },
    continueCount,
    continueCountOnEnter() {
      const { selectedMarkupList, countItemsOpen } = deps()
      const [count, ...others] = selectedMarkupList()
      if (count?.kind !== 'measure-count' || others.length || countItemsOpen) return false
      continueCount()
      return true
    },
    startAddLeader() {
      const markups = deps().selectedMarkupList()
      if (markups.length !== 1 || !takesLeaders(markups[0])) return
      if (markups[0].locked) return void toast.error(LOCKED_MARKUP_MESSAGE)
      const run = pdfAddLeaderTool(markups[0].id)
      startHostedTool(run, { keepsSelection: true })
    },
    gripClick(markup, key, pointer) {
      const { runCommand, setHolePicks, setCountPoints } = deps()
      // ⇧-click on a leader's tip grip deletes that leader.
      const leader = leaderGripTarget(key)
      if (leader && leader.tip !== null && pointer.shiftKey && takesLeaders(markup))
        return void refused(
          runCommand(
            deleteLeaderMutation(markup.id, {
              side: leader.side,
              tip: leader.tip,
            }),
          ),
        )
      if (key === 'continue-start' || key === 'continue-end') {
        const end = key === 'continue-start' ? 'start' : 'end'
        const continued = createPdfChainMeasureTool('measure-polylength', {
          continueFrom: { markupId: markup.id, end },
        })
        startHostedTool(continued)
        return
      }
      // A hole's corner (HF15): picks the hole (⇧ adds), for Hole › and the Inspector's rows.
      const cutout = /^cutout-(\d+)-\d+$/.exec(key)
      if (cutout && markup.kind === 'measure-area') {
        const loop = Number(cutout[1]) + 1
        setHolePicks((current) => {
          const kept = current?.markupId === markup.id && pointer.shiftKey ? current.loops : []
          const loops = kept.includes(loop) ? kept.filter((l) => l !== loop) : [...kept, loop]
          return { markupId: markup.id, loops }
        })
        return
      }
      const match = /^point-(\d+)$/.exec(key)
      if (!match || markup.kind !== 'measure-count') return
      const index = Number(match[1])
      setCountPoints((current) => {
        const kept = current?.markupId === markup.id && pointer.shiftKey ? current.indexes : []
        const indexes = kept.includes(index) ? kept.filter((i) => i !== index) : [...kept, index]
        return { markupId: markup.id, indexes }
      })
    },
  }
  runtime.commands.bind(commands)
  return commands
})
