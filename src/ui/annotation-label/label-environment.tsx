/**
 * What an app supplies once around its label editors: the prefix of the parts' `data-*` attributes
 * and its own color and size controls (`LabelEnvironment` in `types.ts`). The PDF app gives
 * `pdf-label`, so its parts keep the `data-pdf-label-*` attributes its specs read; Auxx Builder's
 * read `data-label-*`.
 */
import { createContext, useContext } from 'react'
import { ColorPopover } from '../color-popover/color-popover'
import type { LabelColorControlProps, LabelEnvironment } from './types'

/** The color control without an app's: the shared popover, no pipette. */
export function LabelColorPopover({
  label,
  state,
  disabled,
  allowNone,
  noneLabel,
  noneFirst,
  triggerClassName,
  children,
  onCommit,
  onError,
}: LabelColorControlProps) {
  const value = state.mixed ? undefined : state.value
  return (
    <ColorPopover
      label={label}
      value={value}
      mixed={state.mixed}
      disabled={disabled}
      allowNone={allowNone}
      {...(noneLabel ? { noneLabel } : {})}
      {...(noneFirst ? { noneFirst } : {})}
      triggerTitle
      triggerClassName={triggerClassName}
      onPick={(color) => onError(onCommit(color))}
      onError={onError}
    >
      {children(value)}
    </ColorPopover>
  )
}

const DEFAULT_ENVIRONMENT: LabelEnvironment = { scope: 'label' }

const LabelEnvironmentContext = createContext<LabelEnvironment>(DEFAULT_ENVIRONMENT)

export const LabelEnvironmentProvider = LabelEnvironmentContext.Provider

export const useLabelEnvironment = (): LabelEnvironment => useContext(LabelEnvironmentContext)

/** The `data-*` attribute naming a part (`data-<scope>-<part>`). */
export const labelPartAttribute = (scope: string, part: string): Record<string, string> => ({
  [`data-${scope}-${part}`]: '',
})

/** `labelPartAttribute` in the nearest environment's scope. */
export function useLabelPart(part: string): Record<string, string> {
  return labelPartAttribute(useLabelEnvironment().scope, part)
}
