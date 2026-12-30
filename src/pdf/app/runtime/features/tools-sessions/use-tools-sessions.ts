/**
 * The tool commands' hook: creates `toolsSessionsFeature` (which binds `startTool`, `endTool`,
 * `toolDone`, `startHostedTool` and `startPaintBucket` on the command port) and holds the
 * tab-change effect, keyed on `activePresentationId` (the followed tab) as both of the root's
 * `[activePresentationId]` reset effects were. Called where the first of them stood (after
 * `cropped`).
 */
import { useEffect } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type ToolCommandsDeps, toolsSessionsFeature } from './tools-sessions'

export function useToolCommands(
  runtime: PdfAppRuntime,
  activePresentationId: string | null | undefined,
  deps: ToolCommandsDeps,
) {
  const api = useRuntimeFeature(runtime, toolsSessionsFeature, deps)
  // Another tab: its own tool state (TAB_CHANGE_STEPS: the run, the tool keeping Pan, the scale
  // region, then the painter, which the root ended in a later effect on the same key).
  useEffect(() => {
    api.tabChanged()
  }, [activePresentationId])
  return api
}
