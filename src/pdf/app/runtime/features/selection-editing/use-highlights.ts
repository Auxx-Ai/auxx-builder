/**
 * The page highlights' React side: creates the feature once per runtime and reads its cells, so
 * the root renders when a highlight or a flash changes, as with the `useState`s before.
 */
import { useEditor } from '../../../../../runtime/react/use-editor'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type HighlightsDeps, highlightsFeature } from './highlights'

const NO_DEPS: HighlightsDeps = {}

export function useHighlights(runtime: PdfAppRuntime) {
  const api = useRuntimeFeature(runtime, highlightsFeature, NO_DEPS)
  const highlights = useEditor(api.highlights)
  const linkFlash = useEditor(api.linkFlash)
  const objectsFlash = useEditor(api.objectsFlash)
  return {
    highlights,
    setHighlights: api.setHighlights,
    linkFlash,
    flashLinkRegion: api.flashLinkRegion,
    objectsFlash,
    flashObjects: api.flashObjects,
  }
}
