/**
 * The arrow-key nudge's React side: creates the feature and gives `nudgeSelection` to the arrow
 * keys (`usePdfNudgeKeys`), at the root's position.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { usePdfNudgeKeys } from '../../../nudge-keys'
import type { PdfAppRuntime } from '../../core'
import { type NudgeDeps, nudgeFeature } from './nudge'

/** What the root passes; `formRuns`, `formState`, `formSessionForm` and `formWiring` are getters. */
export type NudgeInput = Omit<NudgeDeps, 'now'>

export function useNudge(runtime: PdfAppRuntime, input: NudgeInput) {
  const { nudgeSelection, arrowPage } = useRuntimeFeature(runtime, nudgeFeature, input)
  usePdfNudgeKeys(nudgeSelection)
  return { nudgeSelection, arrowPage }
}
