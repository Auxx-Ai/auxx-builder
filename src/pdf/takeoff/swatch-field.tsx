/**
 * The Swatch row: the trigger draws the type's own border, fill and text colors; its dropdown is
 * the grid of `CONDITION_SWATCHES`, drawn alike for every type (fill at `SWATCH_OPACITY.fill`, "Aa"
 * in the swatch's text color), those another type uses dimmed (still pickable). Picking one sets
 * the colors and opacities once. `ConditionSwatchField` in the condition dialog; `SwatchField` on
 * markup and measurement type pages too (TD19). The type's chip shows its fill pattern over the
 * fill; the grid's swatches do not.
 */
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { FieldPanelRow } from '../../ui/field-panel'
import { cn } from '../../ui/lib/utils'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'
import type { PdfFillPattern } from '../model/markup'
import {
  CONDITION_SWATCHES,
  type ConditionSwatch,
  SWATCH_COLUMNS,
  SWATCH_OPACITY,
} from './swatches'

export interface SwatchChipColors {
  stroke: string | null
  fill: string | null
  /** Null: the kind has no text; "Aa" is drawn in the border color. */
  text: string | null
  /** The fill's opacity (the type's), for the fill and its hatch. */
  fillOpacity: number
  /** The hatch drawn over the fill; absent: none. */
  pattern?: PdfFillPattern
}

/** A swatch drawn as on the sheet: the border, the fill washed over white and "Aa" in the text color. */
function SwatchChip({ colors, className }: { colors: SwatchChipColors; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative inline-flex h-5 w-8 shrink-0 items-center justify-center rounded-sm border bg-white font-semibold text-[0.6875rem]',
        className,
      )}
      style={{ borderColor: colors.stroke ?? 'transparent' }}
    >
      {colors.fill && (
        <span
          className="absolute inset-0"
          style={{ background: colors.fill, opacity: colors.fillOpacity }}
        />
      )}
      {colors.pattern && (
        <span className="absolute inset-0 overflow-hidden" style={{ opacity: colors.fillOpacity }}>
          <FillPatternOverlay pattern={colors.pattern.pattern} color={colors.pattern.color} />
        </span>
      )}
      <span className="relative" style={{ color: colors.text ?? colors.stroke ?? undefined }}>
        Aa
      </span>
    </span>
  )
}

export interface SwatchFieldProps {
  /** The type's colors now. */
  current: SwatchChipColors
  /** The swatch those colors are, if any. */
  selected: ConditionSwatch | undefined
  /** Border colors other types (of the same kind, or other conditions) use. */
  used: ReadonlySet<string>
  /** Whether the type has a fill (the grid previews one only then). */
  filled: boolean
  onPick: (swatch: ConditionSwatch) => void
  /** The row's help; null: none (the quick form has no color fields for it to point to). */
  description?: string | null
}

/** The row's description for a type with or without a fill and text. */
export function swatchDescription(filled: boolean, texted: boolean): string {
  const colors = ['line', ...(filled ? ['fill'] : []), ...(texted ? ['text'] : [])]
  const list =
    colors.length === 1
      ? 'the line color'
      : `the ${colors.slice(0, -1).join(', ')} and ${colors[colors.length - 1]} colors together`
  return `Sets ${list}${filled ? ', with the line at full opacity and a soft fill' : ''}. ${colors.length === 1 ? 'It' : 'Each'} can still be changed below.`
}

/** The condition dialog's Swatch row. */
export const ConditionSwatchField = (props: Omit<SwatchFieldProps, 'description'>) => (
  <SwatchField {...props} />
)

/** A Swatch row: the type's chip, and the grid of swatches in a popover. */
export function SwatchField({
  current,
  selected,
  used,
  filled,
  onPick,
  description = 'Sets the border, fill and text colors together, with the line at full opacity and a soft fill. Each can still be changed below.',
}: SwatchFieldProps) {
  const [open, setOpen] = useState(false)
  return (
    <FieldPanelRow title="Swatch" {...(description ? { description } : {})}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="transparent"
            size="sm"
            aria-label="Swatch"
            className="w-full justify-start px-2"
          >
            <SwatchChip colors={current} />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-3" aria-label="Swatches">
          <div
            role="group"
            aria-label="Swatches"
            className="grid gap-1"
            style={{ gridTemplateColumns: `repeat(${SWATCH_COLUMNS}, auto)` }}
          >
            {CONDITION_SWATCHES.map((swatch, index) => {
              const checked = swatch === selected
              const inUse = !checked && used.has(swatch.stroke)
              return (
                <button
                  key={swatch.stroke}
                  type="button"
                  aria-label={`Swatch ${index + 1}${inUse ? ' (in use)' : ''}`}
                  aria-pressed={checked}
                  data-in-use={inUse || undefined}
                  onClick={() => {
                    onPick(swatch)
                    setOpen(false)
                  }}
                  className={cn(
                    'rounded-sm p-0.5 hover:bg-foreground/10 focus:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info',
                    checked && 'ring-2 ring-info',
                    inUse && 'opacity-40 hover:opacity-100',
                  )}
                >
                  <SwatchChip
                    colors={{
                      stroke: swatch.stroke,
                      fill: filled ? swatch.fill : null,
                      text: swatch.text,
                      fillOpacity: SWATCH_OPACITY.fill,
                    }}
                  />
                </button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
    </FieldPanelRow>
  )
}
