/**
 * A measurement type's page in the PDF Types dialog (the dialog itself is
 * `src/pdf/types-dialog/types-dialog.tsx`): its name, subject, style, label and quantity fields,
 * built from the PDF Inspector's field rows and the builder's `LengthInput`. Each field writes at
 * once as one undoable edit of the type; every measurement that follows the type, and does not set
 * the value itself, changes with it (`editMeasurementTypeMutation`). A condition (a type of a
 * takeoff kind) is edited in the Condition dialog instead. Also the kinds' names, the search of the
 * dialog's Measurements group (`measurementTypeTree`) and a type's uses.
 */
import {
  END_MARK_SIZE_LABEL,
  measurementLabelLookPatch,
  measurementTypeLabelLook,
} from '../inspector/measurement-fields'
import { endMarkArrowMm } from '../markups/render/measurements'
import { DIMENSION_SNAP_DISTANCE_MM } from '../../geometry/dimension-line-snap'
import { useState } from 'react'
import { FieldPanel } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { LengthInput } from '../../ui/length-input'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { DisplayPreferences } from '../../units/display'
import { defaultSlopeFormat, formatSlope, parseSlope } from '../../units/slope'
import {
  editMeasurementTypeMutation,
  measurementTypeSettings,
  measurementTypesOfKind,
  type PdfMeasurementValuesPatch,
  renameMeasurementTypeMutation,
  typeQuantityFields,
} from '../commands/measurement-types'
import { fillPatternFieldState } from '../model/fill-pattern-edit'
import {
  LineEndPopover,
  PdfColorField,
  PdfFillPatternField,
  PdfLineStyleField,
  PdfNumberField,
  PdfSelectField,
  PdfTextField,
} from '../inspector/fields'
import { measureEndMarkOptions } from '../inspector/line-end-samples'
import {
  lineWidthPt,
  opacityOfPercent,
  opacityPercent,
  type PdfFieldState,
} from '../inspector/markup-fields'
import { PdfPaperLengthField } from '../inspector/paper-length-field'
import { LABEL_LEADER_GALLERY_OPTIONS, picturedOptions } from '../inspector/pictured-options'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import {
  PDF_COUNT_SYMBOLS,
  PDF_DIMENSION_MEASUREMENT_KINDS,
  PDF_MEASUREMENT_KINDS,
  type PdfCountSymbol,
  type PdfMeasurementKind,
} from '../model/measurement'
import {
  defaultPerimeterFrom,
  isSizedCountType,
  LENGTH_FORMAT_KINDS,
  QUANTITY_FORMAT_KINDS,
  PDF_LINEAR_DRAW_AS,
  PDF_PERIMETER_FROM,
  PERIMETER_FROM_LABELS,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { BAND_JUSTIFICATION_LABELS, LINEAR_DRAW_AS_LABELS } from './label-options'
import { PdfTypeLabelField } from '../inspector/label-field'
import { isMeasurementMarkup } from './scale'
import type { SheetQuery } from '../store/types'
import { swatchDescription, SwatchField } from '../takeoff/swatch-field'
import {
  measurementTypeSwatchFills,
  measurementTypeSwatchStyle,
  swatchOfColors,
  usedMeasurementTypeColors,
} from '../takeoff/swatches'
import { MM_PER_POINT } from '../../units/paper'
import {
  PdfTypeLengthFormatFields,
  PdfTypeQuantityFormatFields,
} from '../inspector/length-format-fields'

/** The kinds' names in the dialog (plural, as the builder's categories). */
export const MEASUREMENT_KIND_LABELS: Readonly<Record<PdfMeasurementKind, string>> = Object.freeze({
  'measure-length': 'Linear dimension',
  'measure-polylength': 'Linear',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'measure-count': 'Count',
  'measure-angle': 'Angle',
  'measure-radius': 'Radius',
  'measure-diameter': 'Diameter',
  'measure-arc-length': 'Arc length',
})

const COUNT_SYMBOL_LABELS: Readonly<Record<PdfCountSymbol, string>> = {
  circle: 'Circle',
  square: 'Square',
  check: 'Check',
  cross: 'Cross',
  triangle: 'Triangle',
  diamond: 'Diamond',
}

/** Real lengths (depth, height) in feet and inches to 1/16″ unless the caller passes its units. */
const DEFAULT_REAL_LENGTH: DisplayPreferences = {
  displayUnits: 'imperial',
  imperialDenominator: 16,
}

export interface PdfMeasurementTypeFieldsProps {
  document: PdfDocument
  /** One atomic command on the open document; answers its refusal or null. */
  onCommand: PdfRunCommand
  type: PdfMeasurementType
  /** Units of real lengths in the type's fields (depth, height); default feet and inches. */
  realLength?: DisplayPreferences
  /** The store's whole-set answers (a type's uses on every page). */
  sheetQuery: SheetQuery
  /** A type not yet made (the Types dialog's draft page, TD27): no follower line. */
  draft?: boolean
}

/** How many measurements use type `typeId`, on every page. */
export const measurementTypeUses = (query: SheetQuery, typeId: string): number =>
  query.usage({ kind: 'condition', id: typeId }).markupIds.length

/** A measurement type's uses at the end of its row: "unused", "1 measurement", … (TD7). */
export const measurementTypeUsesLabel = (count: number) =>
  count === 0 ? 'unused' : count === 1 ? '1 measurement' : `${count} measurements`

/**
 * The kinds the list shows for a search, each with the types listed under it: a type whose name
 * matches, or every type of a kind whose own name matches. With a search, a kind with neither is
 * not listed.
 */
export function measurementTypeTree(document: PdfDocument, query: string) {
  const text = query.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(text)
  return PDF_MEASUREMENT_KINDS.flatMap((kind) => {
    const types = measurementTypesOfKind(document, kind)
    const whole = matches(MEASUREMENT_KIND_LABELS[kind])
    const shown = whole ? types : types.filter((type) => matches(type.name))
    return !text || whole || shown.length ? [{ kind, types: shown }] : []
  })
}

const known = <V,>(value: V): PdfFieldState<V> => ({ value, mixed: false })
const options = picturedOptions

/** The fields of measurement type `type`, each written at once as one undoable edit. */
export function PdfMeasurementTypeFields({
  document,
  onCommand,
  type,
  realLength = DEFAULT_REAL_LENGTH,
  sheetQuery,
  draft = false,
}: PdfMeasurementTypeFieldsProps) {
  const [error, setError] = useState<string | null>(null)
  const kind = type.kind
  const chain = measurementTypeSettings(type)
  const report = (refusal: string | null) => {
    setError(refusal)
    return refusal
  }
  const write = (patch: PdfMeasurementValuesPatch) =>
    report(onCommand(editMeasurementTypeMutation(type.id, patch)))
  const context: MeasurementContext = {
    preferences: realLength,
    revisionId: document.revisionId,
    isStale: (base) => base.revisionId !== document.revisionId,
  }
  const quantities = new Set(typeQuantityFields(type))
  const dimension = (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(kind)
  const linear = kind === 'measure-polylength'
  const band = linear && type.drawAs === 'band'
  const filled = kind === 'measure-area' || band
  // Areas and sized counts draw a fill pattern.
  const patterned = kind === 'measure-area' || (kind === 'measure-count' && isSizedCountType(type))
  const slopeFormat = defaultSlopeFormat(realLength.displayUnits)
  const followers = measurementTypeUses(sheetQuery, type.id)
  const swatchType = { kind, drawAs: type.drawAs, style: chain.style }
  const swatchFills = measurementTypeSwatchFills(swatchType)
  const fillOpacity = {
    percent: opacityPercent(chain.style.fillOpacity),
    mixed: false,
    onCommit: (percent: number) => write({ style: { fillOpacity: opacityOfPercent(percent) } }),
  }
  return (
    <>
      <FieldPanel {...typeDialogFieldPanel}>
        <PdfTextField
          label="Name"
          state={known(type.name)}
          onCommit={(name) => report(onCommand(renameMeasurementTypeMutation(type.id, name)))}
        />
        <PdfTextField
          label="Subject"
          description="Bluebeam's subject; the Markups List groups by it."
          state={known(chain.subject)}
          onCommit={(subject) => write({ subject })}
        />
        <SwatchField
          current={{
            stroke: chain.style.strokeColor,
            fill: chain.style.fillColor,
            text: chain.textColor,
            fillOpacity: chain.style.fillOpacity,
            ...(patterned && chain.style.fillPattern ? { pattern: chain.style.fillPattern } : {}),
          }}
          selected={swatchOfColors({
            stroke: chain.style.strokeColor,
            fill: chain.style.fillColor,
            text: chain.textColor,
          })}
          used={usedMeasurementTypeColors(document, kind, type.id)}
          filled={swatchFills}
          description={swatchDescription(swatchFills, true)}
          onPick={(swatch) =>
            void write({
              style: measurementTypeSwatchStyle(swatchType, swatch),
              textColor: swatch.text,
            })
          }
        />
        <PdfLineStyleField
          labelled
          widthPt={known(lineWidthPt(chain.style.lineWidthMm))}
          pattern={known(chain.style.linePattern)}
          color={known(chain.style.strokeColor)}
          colorLabel="Line color"
          allowNone
          opacity={{
            percent: opacityPercent(chain.style.opacity),
            mixed: false,
            onCommit: (percent) => write({ style: { opacity: opacityOfPercent(percent) } }),
            onCommitWithColor: (strokeColor, percent) =>
              write({ style: { strokeColor, opacity: opacityOfPercent(percent) } }),
          }}
          onCommitWidth={(pt) => write({ style: { lineWidthMm: pt * MM_PER_POINT } })}
          onCommitPattern={(linePattern) => write({ style: { linePattern } })}
          onCommitColor={(strokeColor) => write({ style: { strokeColor } })}
        />
        {linear && (
          <PdfSelectField
            label="Draw as"
            state={known(type.drawAs ?? 'line')}
            gallery={{ columns: 2 }}
            options={options(PDF_LINEAR_DRAW_AS, LINEAR_DRAW_AS_LABELS, 'draw-as')}
            onCommit={(drawAs) => write({ drawAs: drawAs === 'line' ? null : drawAs })}
          />
        )}
        {band && (
          <OptionalLength
            label="Thickness"
            description="Real thickness, scaled by the page's calibration."
            context={context}
            value={type.thicknessMm}
            onWrite={(thicknessMm) => write({ thicknessMm: thicknessMm || null })}
          />
        )}
        {band && (
          <PdfSelectField
            label="Justification"
            description="Which face of the band lies on the drawn path."
            state={known(type.justification ?? 'center')}
            gallery={{ columns: 3 }}
            // Left, Center, Right as tiles, as the Inspector orders them.
            options={options(
              ['left', 'center', 'right'] as const,
              BAND_JUSTIFICATION_LABELS,
              'band-justification',
            )}
            onCommit={(justification) =>
              write({ justification: justification === 'center' ? null : justification })
            }
          />
        )}
        {filled && (
          <PdfColorField
            label="Fill color"
            state={known(chain.style.fillColor)}
            allowNone
            opacity={{
              ...fillOpacity,
              onCommitWithColor: (fillColor, percent) =>
                write({ style: { fillColor, fillOpacity: opacityOfPercent(percent) } }),
            }}
            onCommit={(fillColor) => write({ style: { fillColor } })}
          />
        )}
        {patterned && (
          <PdfFillPatternField
            state={fillPatternFieldState([chain.style.fillPattern])!}
            opacity={fillOpacity}
            onCommit={(fillPattern) => write({ style: { fillPattern } })}
          />
        )}
        {dimension && (
          // One shape for both ends and its size (ES4): the Inspector's popover; an empty size is
          // Auto (null removes the type's).
          <LineEndPopover
            label="End marks"
            description={`The marks at the dimension line's ends, and their ${END_MARK_SIZE_LABEL.toLowerCase()} (empty: Auto, by the text size).`}
            options={measureEndMarkOptions()}
            shape={known(chain.lineEnds)}
            size={known(chain.endMarkSizeMm)}
            autoSizeMm={endMarkArrowMm({
              endMarkSizeMm: null,
              textHeightMm: chain.textSizePt * MM_PER_POINT,
            })}
            onCommitShape={(lineEnds) => write({ lineEnds })}
            onCommitSize={(endMarkSizeMm) => write({ endMarkSizeMm })}
          />
        )}
        {kind === 'measure-length' && (
          // dimension-line-snap.md (DLS3): the spacing of the rows a dimension line snaps to
          // beside a parallel one; the default when the type saves none.
          <PdfPaperLengthField
            label="Snap distance"
            description="On the paper: the spacing of the rows a dimension line snaps to beside a parallel dimension."
            state={known(type.snapDistanceMm ?? DIMENSION_SNAP_DISTANCE_MM)}
            min={0.1}
            onCommit={(snapDistanceMm) => write({ snapDistanceMm })}
          />
        )}
        <PdfTypeLabelField
          document={document}
          kind={kind}
          type={type}
          follower={document.records.markups.find(
            (markup) => isMeasurementMarkup(markup) && markup.typeId === type.id,
          )}
          value={chain.labelText}
          own={type.labelText !== undefined}
          // The text style in the row's editor, as the Inspector's.
          look={measurementTypeLabelLook(chain)}
          onCommit={(label) => write({ label })}
          onCommitLook={(patch) => write(measurementLabelLookPatch(patch))}
          onReset={() => void write({ label: null })}
        />
        {/* When the followers' moved labels draw a leader (LB19), after the Label as on every type page. */}
        <PdfSelectField
          label="Leader"
          description="When a moved label draws a line back to its measurement."
          state={known(chain.labelLeader)}
          gallery={{ columns: 2 }}
          options={LABEL_LEADER_GALLERY_OPTIONS}
          onCommit={(labelLeader) => write({ labelLeader })}
        />
        {LENGTH_FORMAT_KINDS.includes(kind) &&
          (kind !== 'measure-count' || isSizedCountType(type)) && (
            <PdfTypeLengthFormatFields
              length={type.length}
              onCommit={(length) => write({ length })}
            />
          )}
        {QUANTITY_FORMAT_KINDS.includes(kind) &&
          (kind !== 'measure-count' || isSizedCountType(type)) && (
            <PdfTypeQuantityFormatFields
              format={type.quantityFormat}
              onCommit={(quantityFormat) => write({ quantityFormat })}
            />
          )}
        {kind === 'measure-count' && (
          <PdfSelectField
            label="Count symbol"
            state={known(chain.countSymbol)}
            gallery={{ columns: 3 }}
            options={options(PDF_COUNT_SYMBOLS, COUNT_SYMBOL_LABELS, 'count-symbol')}
            onCommit={(countSymbol) => write({ countSymbol })}
          />
        )}
        {kind === 'measure-count' && (
          <PdfPaperLengthField
            label="Symbol size"
            description="On the paper."
            state={known(chain.countSizeMm)}
            min={0.1}
            onCommit={(countSizeMm) => write({ countSizeMm })}
          />
        )}
        {quantities.has('depthMm') && (
          <OptionalLength
            label="Thickness"
            description="Gives the volume."
            context={context}
            value={type.quantities.depthMm}
            onWrite={(depthMm) => write({ quantities: { depthMm } })}
          />
        )}
        {quantities.has('heightMm') && (
          <OptionalLength
            label="Height"
            description={
              type.kind === 'measure-area'
                ? 'The clear height (as a zone gives one): formulas read it outside zones.'
                : 'Gives the wall area.'
            }
            context={context}
            value={type.quantities.heightMm}
            onWrite={(heightMm) => write({ quantities: { heightMm } })}
          />
        )}
        {quantities.has('deductMm') && (
          <OptionalLength
            label="Deduct"
            description="Taken off the Height for wall area and volume, such as the slab above a beam."
            context={context}
            value={type.quantities.deductMm}
            onWrite={(deductMm) => write({ quantities: { deductMm } })}
          />
        )}
        {quantities.has('slopeRad') && (
          <PdfTextField
            label="Slope"
            description="A pitch such as 6/12, or an angle; empty for none."
            state={known(
              type.quantities.slopeRad ? formatSlope(type.quantities.slopeRad, slopeFormat) : '',
            )}
            onCommit={(text) => {
              if (!text.trim()) return write({ quantities: { slopeRad: null } })
              const parsed = parseSlope(text, slopeFormat)
              return parsed.ok ? write({ quantities: { slopeRad: parsed.radians } }) : parsed.error
            }}
          />
        )}
        {quantities.has('wastePercent') && (
          <PdfNumberField
            label="Waste"
            description="Added last."
            state={known(chain.quantities.wastePercent ?? 0)}
            unit="%"
            min={0}
            step={1}
            onCommit={(wastePercent) => write({ quantities: { wastePercent } })}
          />
        )}
        {quantities.has('perimeterFrom') && (
          <PdfSelectField
            label="Perimeter from"
            description="Which loop lengths the perimeter quantity counts: Outer (outlines of filled parts), Inner (holes) or Total."
            state={known(chain.quantities.perimeterFrom ?? defaultPerimeterFrom(type.kind))}
            gallery={{ columns: 3 }}
            options={options(PDF_PERIMETER_FROM, PERIMETER_FROM_LABELS, 'perimeter-from')}
            onCommit={(perimeterFrom) => write({ quantities: { perimeterFrom } })}
          />
        )}
      </FieldPanel>
      {!draft && (
        <p className="px-1 text-xs text-primary-500">
          {followers === 0
            ? 'No measurement follows this type.'
            : `${measurementTypeUsesLabel(followers)} follow${followers === 1 ? 's' : ''} this type.`}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  )
}

/**
 * A real length that may be absent: the builder's `LengthInput`, with the override dot resetting a
 * set value to the system default (none).
 */
function OptionalLength({
  label,
  description,
  context,
  value,
  onWrite,
}: {
  label: string
  description: string
  context: MeasurementContext
  value: number | undefined
  onWrite: (mm: number | null) => string | null
}) {
  return (
    <LengthInput
      context={context}
      label={label}
      description={description}
      value={value}
      apply={(mm) => onWrite(mm)}
      override={{
        active: value !== undefined,
        onReset: () => void onWrite(null),
        label,
        from: 'default',
        tooltip:
          value === undefined ? `No ${label.toLowerCase()}` : `Remove the ${label.toLowerCase()}`,
      }}
    />
  )
}
