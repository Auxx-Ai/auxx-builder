/**
 * The label's look as one compact row: Font (family), Size, Bold, Italic, the label color (its
 * "Follow line" first where the look has one) and the background, each only where the look offers
 * it. Each change is one commit (`LabelLookPatch`); a refusal shows under the row in
 * `--destructive`. The color and size controls are the app's where its `LabelEnvironment` gives
 * them: the PDF app's points Size (`sizePt`), the builder's size menu of named and typed text
 * heights (`size`).
 */
import { Bold, Italic } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { LabelLookPatch } from '../../model/annotation-label'
import { IconButton } from '../components/icon-button'
import { FontFamilySelect } from '../font-family-select'
import { cn } from '../lib/utils'
import { LabelColorPopover, useLabelEnvironment, useLabelPart } from './label-environment'
import { LABEL_MAX_SIZE_PT, labelBoldUnavailableReason, labelColorShown } from './label-model'
import type { LabelFieldState, LabelToolbarProps } from './types'

/** One toggle of the look; `aria-pressed="mixed"` while the selection differs. */
export function LabelStyleToggle({
  label,
  state,
  disabled,
  disabledReason,
  children,
  onCommit,
}: {
  label: string
  state: LabelFieldState<boolean>
  disabled?: boolean
  /** Why it is unavailable (the tooltip); its value stays shown. */
  disabledReason?: string | undefined
  children: ReactNode
  onCommit(on: boolean): void
}) {
  return (
    <IconButton
      size="icon-sm"
      variant="ghost"
      label={label}
      aria-pressed={state.mixed ? 'mixed' : !!state.value}
      disabled={disabled || !!disabledReason}
      {...(disabledReason ? { disabledReason, wrap: true } : {})}
      className="aria-pressed:bg-primary-200 aria-[pressed=mixed]:bg-primary-200/50"
      onClick={() => onCommit(state.mixed || !state.value)}
    >
      {children}
    </IconButton>
  )
}

export function LabelToolbar({ look, disabled, onCommit }: LabelToolbarProps) {
  const [error, setError] = useState<string | null>(null)
  const { ColorControl = LabelColorPopover, SizeControl, SizeMenuControl } = useLabelEnvironment()
  const part = useLabelPart('toolbar')
  const commit = (patch: LabelLookPatch) => {
    const refusal = onCommit(patch)
    setError(refusal)
    return refusal
  }
  const { family, background, sizePt, size } = look
  const colorShown = labelColorShown(look)
  return (
    <div {...part} className="flex flex-col gap-1 border-t px-2 py-1.5">
      <div role="group" aria-label="Label look" className="flex items-center gap-1">
        {family && (
          <FontFamilySelect
            aria-label="Font"
            className="min-w-0 flex-1"
            disabled={disabled}
            value={family.value}
            mixed={family.mixed}
            onValueChange={(next) => commit({ family: next })}
          />
        )}
        {sizePt && SizeControl && (
          <SizeControl
            label="Size"
            className="w-20 shrink-0"
            state={sizePt}
            min={1}
            max={LABEL_MAX_SIZE_PT}
            {...(disabled !== undefined ? { disabled } : {})}
            onCommit={(next) => commit({ sizePt: next })}
          />
        )}
        {size && SizeMenuControl && (
          <SizeMenuControl
            label="Size"
            className="w-20 shrink-0"
            size={size}
            {...(disabled !== undefined ? { disabled } : {})}
            onCommit={(choice) => commit({ size: choice })}
            onError={setError}
          />
        )}
        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
        <LabelStyleToggle
          label="Bold"
          state={look.bold}
          disabled={disabled}
          disabledReason={labelBoldUnavailableReason(look)}
          onCommit={(bold) => commit({ bold })}
        >
          <Bold />
        </LabelStyleToggle>
        <LabelStyleToggle
          label="Italic"
          state={look.italic}
          disabled={disabled}
          onCommit={(italic) => commit({ italic })}
        >
          <Italic />
        </LabelStyleToggle>
        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border" />
        <ColorControl
          label="Label color"
          state={look.color}
          disabled={disabled}
          {...(look.colorNone
            ? { allowNone: true, noneLabel: look.colorNone, noneFirst: true }
            : {})}
          triggerClassName="size-7 shrink-0 p-0"
          onCommit={(color) => commit({ color })}
          onError={setError}
        >
          {() => (
            <span aria-hidden="true" className="flex flex-col items-center leading-none">
              <span className="text-[13px] font-semibold">A</span>
              <span
                className="mt-0.5 h-0.5 w-3.5 rounded-full"
                style={{
                  background: colorShown.mixed ? undefined : (colorShown.value ?? undefined),
                }}
              />
            </span>
          )}
        </ColorControl>
        {background && (
          <ColorControl
            label="Label background"
            state={background}
            disabled={disabled}
            allowNone
            triggerClassName="size-7 shrink-0 p-0"
            onCommit={(next) => commit({ background: next })}
            onError={setError}
          >
            {(value) => (
              <span
                aria-hidden="true"
                className={cn(
                  'size-3.5 rounded-sm border border-primary-300',
                  !value && 'border-dashed',
                )}
                style={value ? { background: value } : {}}
              />
            )}
          </ColorControl>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-[var(--destructive)]">
          {error}
        </p>
      )}
    </div>
  )
}
