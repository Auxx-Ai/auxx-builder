/**
 * How a PDF type is drawn small. The Types dialog's rows show its sample: a small square with the
 * type's line color as its border and its fill inside (a text kind: its text color). Every type
 * picker's entries and trigger show its kind icon with the type's color as a dot (TD24), the way
 * the builder's type selector draws type icons and the Takeoff panel draws conditions. A type with
 * a fill pattern shows its hatch over the fill in both.
 */
import type { ReactNode } from 'react'
import { measurementTypeSettings } from '../commands/measurement-types'
import { FILLED_MARKUP_KINDS, FRAMED_TYPE_KINDS } from '../inspector/markup-fields'
import type { PdfDocument } from '../model/document'
import type { PdfFillPattern, PdfMarkupFont } from '../model/markup'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'
import { typeSwatchPattern } from '../takeoff/swatches'
import type { PdfMeasurementKind } from '../model/measurement'
import { PDF_TYPED_KIND_ICONS } from './kind-icons'
import { markupTypeValue, type PdfMarkupType, type PdfTypedMarkupKind } from '../model/markup-type'
import type { PdfMeasurementType } from '../model/measurement-type'

/** A type's colors: its line color (a text kind: its text color), its fill, their opacities. */
function pdfTypeColors(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMarkupType | PdfMeasurementType,
): {
  stroke: string | null
  fill: string | null
  opacity: number
  fillOpacity: number
  pattern: PdfFillPattern | undefined
} {
  const pattern = typeSwatchPattern(type)
  if ((document.records.markupTypes ?? []).some((each) => each.id === type.id)) {
    const markup = type as PdfMarkupType
    const value = <V,>(field: Parameters<typeof markupTypeValue>[2]) =>
      markupTypeValue(markup, markup.kind, field) as V
    const stroke =
      value<string | null>('strokeColor') ?? value<PdfMarkupFont | undefined>('font')?.color
    const fill =
      FILLED_MARKUP_KINDS.has(markup.kind) || FRAMED_TYPE_KINDS.has(markup.kind)
        ? value<string | null>('fillColor')
        : null
    return {
      stroke: stroke ?? null,
      fill,
      opacity: value<number>('opacity'),
      fillOpacity: value<number>('fillOpacity'),
      pattern,
    }
  }
  const { style } = measurementTypeSettings(type as PdfMeasurementType)
  return {
    stroke: style.strokeColor,
    fill: style.fillColor,
    opacity: style.opacity,
    fillOpacity: style.fillOpacity,
    pattern,
  }
}

/**
 * A kind's icon with a color dot at its lower right (none without a color: a None entry). The
 * Takeoff panel's `ConditionIcon` draws conditions with it too.
 */
export function PdfKindIcon({
  kind,
  color,
  pattern,
}: {
  kind: PdfTypedMarkupKind | PdfMeasurementKind
  color: string | null
  /** The type's fill pattern, hatched over the dot. */
  pattern?: PdfFillPattern
}) {
  const Icon = PDF_TYPED_KIND_ICONS[kind]
  return (
    <span className="relative flex shrink-0 items-center" aria-hidden="true">
      <Icon className="size-4" />
      {color && (
        <span
          className="absolute -right-1 -bottom-1 size-2 overflow-hidden rounded-full border border-background"
          style={{ background: color }}
          data-type-swatch
        >
          {pattern && <FillPatternOverlay pattern={pattern.pattern} color={pattern.color} />}
        </span>
      )}
    </span>
  )
}

/** A type's icon in the pickers: its kind's icon, its fill (else line color) as the dot. */
export function pdfTypeIcon(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMarkupType | PdfMeasurementType,
): ReactNode {
  const { stroke, fill, pattern } = pdfTypeColors(document, type)
  return (
    <PdfKindIcon
      kind={type.kind}
      color={fill ?? stroke ?? '#888888'}
      {...(pattern ? { pattern } : {})}
    />
  )
}

/** The icon of the markup or measurement type `typeId`; undefined when there is none (None). */
export function pdfTypeIconById(
  document: Pick<PdfDocument, 'records'>,
  typeId: string,
): ReactNode | undefined {
  const type =
    (document.records.markupTypes ?? []).find((each) => each.id === typeId) ??
    document.records.measurementTypes.find((each) => each.id === typeId)
  return type ? pdfTypeIcon(document, type) : undefined
}

/** A type's sample: its line color as the border, its fill inside (a text kind: its text color). */
export function pdfTypeSample(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMarkupType | PdfMeasurementType,
): ReactNode {
  return <TypeSample {...pdfTypeColors(document, type)} />
}

function TypeSample({
  stroke,
  fill,
  opacity,
  fillOpacity,
  pattern,
}: {
  stroke: string | null
  fill: string | null
  opacity: number
  fillOpacity: number
  pattern: PdfFillPattern | undefined
}) {
  const shown = (value: number) => Math.max(0.35, Math.min(1, value ?? 1))
  return (
    <span aria-hidden="true" className="relative block size-3.5 shrink-0">
      <span
        className="absolute inset-0.5 overflow-hidden"
        style={{ background: fill ?? 'transparent', opacity: shown(fillOpacity) }}
      >
        {pattern && <FillPatternOverlay pattern={pattern.pattern} color={pattern.color} />}
      </span>
      <span
        className="absolute inset-0 rounded-[3px] border-2 border-muted-foreground"
        style={{ ...(stroke ? { borderColor: stroke } : {}), opacity: shown(opacity) }}
      />
    </span>
  )
}
