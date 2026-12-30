/**
 * The sketch commands' hook, called where `arrowPage` stood: creates `sketchCommandsFeature`
 * (`arrowPage`, `openCountItems`, `editSketch`, `drawSlopeArrow`, bound on the command port).
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type SketchCommandsDeps, sketchCommandsFeature } from './sketch-commands'

export function useSketchCommands(runtime: PdfAppRuntime, deps: SketchCommandsDeps) {
  return useRuntimeFeature(runtime, sketchCommandsFeature, deps)
}
