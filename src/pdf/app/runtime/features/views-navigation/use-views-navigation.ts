/**
 * The views and navigation feature's instance: created once per runtime, early in the root (before
 * `storedFrame`), so the holders it carries are there for the code that reads them at event time.
 * The root publishes it as `viewsNavigation` right after the call; the feature's other hooks read
 * it from the results board.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { viewsNavigationFeature } from './views-navigation'

export function useViewsNavigation(runtime: PdfAppRuntime) {
  return useRuntimeFeature(runtime, viewsNavigationFeature, undefined)
}
