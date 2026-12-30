/**
 * The mismatch prompts of a Count run and of a Linear's Detect, PA-6c: Use the matching condition,
 * or Create one (its own undo step), which is pending until the document holds it. The tools reach
 * the app through the command port (`showCountMismatch`, `showLinearMismatch`); the pending answers
 * and their effects are in `use-mismatch-prompts.ts`.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import {
  addBandConditionMutation,
  addSizedCountConditionMutation,
} from '../../../../commands/takeoff'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfToolEvent } from '../../../../tools/common'
import { MEASURE_TYPE_FIELD } from '../../../../tools/measure/chain/measure-tool-common'
import type {
  PdfLinearMismatch,
  PdfLinearRequest,
} from '../../../../tools/measure/chain/linear-detect'
import {
  COUNT_CONDITION_FIELD,
  countConditionChoice,
  type PdfCountMismatch,
  type PdfCountRequest,
} from '../../../../tools/measure/count'
import { toast } from '../../../../../ui/components/sonner'
import { showMismatchPrompt, typed } from '../../../app-helpers'
import { definePdfAppFeature } from '../feature'

/** The toast of a Count run's mismatch prompt. */
export const COUNT_MISMATCH_TOAST = 'pdf-count-mismatch'
/** The toast of a Linear's Detect mismatch prompt. */
export const LINEAR_MISMATCH_TOAST = 'pdf-linear-mismatch'

export interface PendingCountChoice {
  seq: number
  typeId: string
}

export interface MismatchPromptDeps {
  runCommand: PdfRunCommand
  /** `toolHost.send`. */
  send: (event: PdfToolEvent) => void
  setPendingCountChoice: (choice: PendingCountChoice | null) => void
  setPendingLinearType: (typeId: string | null) => void
}

export interface MismatchPromptCommands {
  /** A Count run's request: its prompt shown or taken away. */
  showCountMismatch(request: PdfCountRequest): void
  /** A Linear's Detect request: its prompt shown or taken away. */
  showLinearMismatch(request: PdfLinearRequest): void
}

declare module '../../core' {
  interface PdfAppCommands extends MismatchPromptCommands {}
}

/**
 * A mismatch prompt's answer (Count, Linear): the matching condition is used, else the new one
 * `add` makes (its own undo step) is pending until the document holds it.
 */
export function chooseMismatchCondition(
  runCommand: PdfRunCommand,
  matchTypeId: string | null,
  use: (typeId: string) => void,
  add: (onAdded: (id: string) => void) => Parameters<PdfRunCommand>[0],
  pend: (typeId: string) => void,
): void {
  if (matchTypeId) return void use(matchTypeId)
  let added = ''
  const refusal = runCommand(
    add((id) => {
      added = id
    }),
  )
  if (refusal || !added) return void toast.error(refusal ?? 'The condition could not be added.')
  pend(added)
}

/** The event that answers Count's prompt `seq` with condition `typeId`. */
export const countChoiceEvent = (seq: number, typeId: string) =>
  typed(COUNT_CONDITION_FIELD, countConditionChoice(seq, typeId))

/** The event that sets a Linear run's condition to `typeId`. */
export const linearTypeEvent = (typeId: string) => typed(MEASURE_TYPE_FIELD, typeId)

export const mismatchPromptsFeature = definePdfAppFeature<
  MismatchPromptDeps,
  MismatchPromptCommands & FeatureInstance
>('tools-sessions.mismatch', ({ runtime, deps }) => {
  const chooseCountCondition = (mismatch: PdfCountMismatch) =>
    chooseMismatchCondition(
      deps().runCommand,
      mismatch.matchTypeId,
      (typeId) => deps().send(countChoiceEvent(mismatch.seq, typeId)),
      (onAdded) =>
        addSizedCountConditionMutation(
          mismatch.activeTypeId,
          mismatch.detection.footprint,
          mismatch.newName,
          { onAdded },
        ),
      (typeId) => deps().setPendingCountChoice({ seq: mismatch.seq, typeId }),
    )
  const chooseLinearCondition = (mismatch: PdfLinearMismatch) =>
    chooseMismatchCondition(
      deps().runCommand,
      mismatch.matchTypeId,
      (typeId) => deps().send(linearTypeEvent(typeId)),
      (onAdded) =>
        addBandConditionMutation(mismatch.activeTypeId, mismatch.widthMm, mismatch.newName, {
          onAdded,
        }),
      (typeId) => deps().setPendingLinearType(typeId),
    )
  const commands: MismatchPromptCommands = {
    showCountMismatch: (request) =>
      showMismatchPrompt(COUNT_MISMATCH_TOAST, request, chooseCountCondition),
    showLinearMismatch: (request) =>
      showMismatchPrompt(LINEAR_MISMATCH_TOAST, request, chooseLinearCondition),
  }
  runtime.commands.bind(commands)
  return commands
})
