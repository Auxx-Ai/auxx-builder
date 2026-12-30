/**
 * The text and dimension commands' React side: creates the feature once per runtime. The root's
 * input is the deps object itself (not spread), so its getters are read only when a command runs.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type TextCommandsDeps, textCommandsFeature } from './text-commands'

export function useTextCommands(runtime: PdfAppRuntime, input: TextCommandsDeps) {
  const api = useRuntimeFeature(runtime, textCommandsFeature, input)
  return {
    openMarkupText: api.openMarkupText,
    editText: api.editText,
    dimensionString: api.dimensionString,
    markupDoubleClick: api.markupDoubleClick,
    commitMarkupText: api.commitMarkupText,
    cancelMarkupText: api.cancelMarkupText,
  }
}
