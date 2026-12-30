/**
 * The activities' hook, called after `chestRunning` (the last value they read): creates
 * `toolActivitiesFeature`, whose getters read this render's values from then on.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type ToolActivityDeps, toolActivitiesFeature } from './activities'

export function useToolActivities(runtime: PdfAppRuntime, deps: ToolActivityDeps): void {
  useRuntimeFeature(runtime, toolActivitiesFeature, deps)
}
