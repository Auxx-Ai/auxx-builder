/**
 * The scale commands' hook, called where `chooseScale` stood: creates `scaleCommandsFeature` (bound
 * on the command port) and gives the root its commands and Calibrate's Scale list family under
 * their old names.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type ScaleCommandsDeps, scaleCommandsFeature, scaleListFamilyOf } from './scale-commands'

export function useScaleCommands(
  runtime: PdfAppRuntime,
  { units, ...deps }: Omit<ScaleCommandsDeps, 'scaleListFamily'> & { units: string },
) {
  const scaleListFamily = scaleListFamilyOf(units)
  const commands = useRuntimeFeature(runtime, scaleCommandsFeature, { ...deps, scaleListFamily })
  return { ...commands, scaleListFamily }
}
