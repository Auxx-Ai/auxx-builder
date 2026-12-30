/**
 * The Inspector's sections of a measurement (PDF-3 brief, P3-n) and the page section's scale rows.
 * **Type** (**Condition** for takeoff kinds): the searchable list with Edit below it across the
 * whole row, Reset to type on the override mark before it. **Measurement**: the label as drawn,
 * the value and every quantity, the scale used and where it comes from and the outside-region warning.
 * **Appearance**: the Line row (width, style and color with the opacity, as a
 * markup's), fill, end marks, justification, the count symbol and last the Label row of every
 * labelled kind (`PdfMarkupLabelRow`: the label's text, and its text style, bold, italic, color and
 * size, in the row's editor). **Quantities**: depth, height, slope, waste and Perimeter from. A
 * value the measurement sets itself is marked and resets to its type from the mark; the Line and
 * the Label row have one mark over their values. Several
 * measurements show Mixed where they differ; each edit is one undoable command over all of them.
 * The subject stays in the Review section (with its mark).
 *
 * WIRING for `P3-o`: `PdfMarkupInspector` renders this section itself (its `onCalibrate` and
 * `onEditType` props pass through). Put `PdfPageScaleRows` in the Inspector's Page section with
 * `onCalibrate` opening the Calibrate dialog (Choose a scale) for that page.
 */
import { AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../../ui/components/button'
import { FieldNote, FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { LengthInput } from '../../ui/length-input'
import type { MeasurementContext } from '../../ui/measurement-field'
import type { DisplayPreferences } from '../../units/display'
import { MM_PER_POINT } from '../../units/paper'
import { formatSlope, parseSlope } from '../../units/slope'
import {
  makeMeasurementTypeFromSelectionMutation,
  otherMeasurementTypeFollowers,
  type PdfMeasurementValuesPatch,
  resetMeasurementsToTypeMutation,
  updateMeasurementTypeFromSelectionMutation,
  setMeasurementOverridesMutation,
  setMeasurementsJustificationMutation,
  setMeasurementsTypeMutation,
} from '../commands/measurement-types'
import type { PdfMeasurementField } from '../measure/chain'
import { measureLengthFormat } from '../measure/format'
import { unitsOptions } from '../measure/ui/calibrate-model'
import { BAND_JUSTIFICATION_LABELS } from '../measure/label-options'
import { PDF_PERIMETER_FROM, PERIMETER_FROM_LABELS } from '../model/measurement-type'
import type { PdfDocument } from '../model/document'
import { isTakeoffKind } from '../model/takeoff'
import { PDF_COUNT_SYMBOLS } from '../model/measurement'
import { PdfLengthFormatFields, type PdfLengthFormatRow } from './length-format-fields'
import {
  LineEndPopover,
  PdfColorField,
  PdfFillPatternField,
  PdfLineStyleField,
  PdfNumberField,
  PdfOutputRow,
  type PdfRowOverride,
  PdfSelectField,
  PdfTextField,
} from './fields'
import { measureEndMarkOptions } from './line-end-samples'
import { PdfPaperLengthField } from './paper-length-field'
import { lineWidthPt, opacityOfPercent, opacityPercent, type PdfFieldState } from './markup-fields'
import {
  COUNT_SYMBOL_LABELS,
  type PdfChainFieldState,
  measurementLabelLookPatch,
  type PdfMeasurementFieldStates,
  pageScaleState,
} from './measurement-fields'
import { FOLLOW_LINE_LABEL } from '../markup-types/label-font-fields'
import type { PdfRunCommand } from './run-command'
import { PdfTypePickerField } from './type-picker-field'
import { PdfDimensionTextSection } from './dimension-text-section'
import { PdfMarkupLabelRow } from './label-field'
import { picturedOptions } from './pictured-options'

/** Real lengths (depth, height) without one common scale: feet and inches to 1/16″. */
const DEFAULT_REAL_LENGTH: DisplayPreferences = {
  displayUnits: 'imperial',
  imperialDenominator: 16,
}

const options = picturedOptions

/** A dimension's end marks with their samples. */
const END_MARK_OPTIONS = measureEndMarkOptions()
/** The Units choices of the Format section, and its rows as the override marks name them. */
const UNITS_OPTIONS = unitsOptions()
const FORMAT_ROW_LABELS: Readonly<Record<PdfLengthFormatRow, string>> = {
  units: 'Units',
  precision: 'Precision',
  fractionFormat: 'Fractions',
  imperialNotation: 'Notation',
}

/** The values of the Line row and of the Label row's text style (one override mark each). */
const LINE_FIELDS = ['lineWidthMm', 'linePattern', 'strokeColor', 'opacity'] as const
const TEXT_FIELDS = [
  'textSizePt',
  'textColor',
  'textBold',
  'textItalic',
  'textFamily',
  'textBackground',
] as const
/** The symbols' pictures are `GR-D`'s (`count-symbol/<value>`), shared with the condition dialog. */
const SYMBOL_OPTIONS = options(PDF_COUNT_SYMBOLS, COUNT_SYMBOL_LABELS, 'count-symbol')
const PERIMETER_FROM_OPTIONS = options(PDF_PERIMETER_FROM, PERIMETER_FROM_LABELS, 'perimeter-from')
/** Left, Center, Right, as the Linear tool's bar orders them. */
const JUSTIFICATION_OPTIONS = options(
  ['left', 'center', 'right'] as const,
  BAND_JUSTIFICATION_LABELS,
  'band-justification',
)

/** A chain state mapped through `map` (Mixed stays Mixed). */
const shown = <V, W>(state: PdfFieldState<V>, map: (value: V) => W): PdfFieldState<W> =>
  state.mixed || state.value === undefined
    ? { value: undefined, mixed: state.mixed }
    : { value: map(state.value), mixed: false }

/** Whether every measurement of `ids` is of a takeoff kind (its type is a condition). */
export function isConditionSelection(document: PdfDocument, ids: readonly string[]): boolean {
  const wanted = new Set(ids)
  const kinds = document.records.markups.filter((m) => wanted.has(m.id)).map((m) => m.kind)
  return kinds.length > 0 && kinds.every(isTakeoffKind)
}

export interface PdfMeasurementSectionProps {
  document: PdfDocument
  /** From `measurementFieldStates` over the selection. */
  fields: PdfMeasurementFieldStates
  /** The selected measurements' ids. */
  ids: readonly string[]
  run: PdfRunCommand
  /** Opens Calibrate (Choose a scale) for a page; shown while a measurement is not calibrated. */
  onCalibrate?: (pageId: string) => void
  /** The page of the first selected measurement (for `onCalibrate`). */
  pageId?: string
  /** Opens the types dialog on a type. */
  onEditType?: (typeId: string) => void
  /** One selected area's rows of its holes fields (HF15); absent: none. */
  holeFields?: ReactNode
}

export function PdfMeasurementSection({
  document,
  fields,
  ids,
  run,
  onCalibrate,
  pageId,
  onEditType,
  holeFields = null,
}: PdfMeasurementSectionProps) {
  const readOnly = fields.anyLocked
  // The color a label following the line draws in (the first measurement's line).
  const lineColor = fields.strokeColor.mixed
    ? undefined
    : (fields.strokeColor.value ?? fields.fillColor?.value ?? undefined)
  const write = (patch: PdfMeasurementValuesPatch) =>
    run(setMeasurementOverridesMutation(ids, patch))
  const reset = (field: PdfMeasurementField | 'all') =>
    run(resetMeasurementsToTypeMutation(ids, field === 'all' ? 'all' : [field]))
  /** The override mark of a chain row. */
  const mark = (state: PdfChainFieldState<unknown>, label: string): PdfRowOverride => ({
    active: state.overridden === 'all',
    some: state.overridden === 'some',
    label,
    from: 'type',
    disabled: readOnly,
    onReset: () => void reset(state.field),
  })
  /** One mark over the values of a compact row: marked when any is own; its reset resets them all. */
  const markOf = (
    label: string,
    states: PdfChainFieldState<unknown>[],
    alsoReset: readonly PdfMeasurementField[] = [],
  ): PdfRowOverride => ({
    active: states.some((state) => state.overridden === 'all'),
    some: states.some((state) => state.overridden === 'some'),
    label,
    from: 'type',
    disabled: readOnly,
    onReset: () =>
      void run(
        resetMeasurementsToTypeMutation(ids, [...states.map((state) => state.field), ...alsoReset]),
      ),
  })
  const preferences = fields.format ? measureLengthFormat(fields.format) : DEFAULT_REAL_LENGTH
  const context: MeasurementContext = {
    preferences,
    revisionId: document.revisionId,
    isStale: (base) => base.revisionId !== document.revisionId,
  }
  const slopeFormat = fields.format?.slopeFormat ?? 'rise-12'
  const typeId = fields.typeId
  // Takeoff kinds call their type a condition.
  const conditions = isConditionSelection(document, ids)
  const opacity = shown(fields.opacity, opacityPercent)
  const fillOpacity = fields.fillOpacity && shown(fields.fillOpacity, opacityPercent)
  const fillOpacityEdit = fillOpacity && {
    percent: fillOpacity.value,
    mixed: fillOpacity.mixed,
    onCommit: (percent: number) => write({ style: { fillOpacity: opacityOfPercent(percent) } }),
  }
  const fillOpacitySlider = fillOpacityEdit ? { opacity: fillOpacityEdit } : {}
  // The Fill color's slider writes a typed `#rrggbbaa` with its color (the Pattern's color is
  // another one).
  const fillColorSlider = fillOpacityEdit
    ? {
        opacity: {
          ...fillOpacityEdit,
          onCommitWithColor: (fillColor: string, percent: number) =>
            write({ style: { fillColor, fillOpacity: opacityOfPercent(percent) } }),
        },
      }
    : {}
  const hasQuantities = !!(
    fields.depthMm ||
    fields.deductMm ||
    fields.slopeRad ||
    fields.wastePercent ||
    fields.perimeterFrom ||
    holeFields
  )
  return (
    <>
      {typeId && (
        // The Type row as markups and the builder lay it out: the picker takes the whole row, the
        // override mark before it resets every own value to the type (Reset to type).
        <InspectorSection title={conditions ? 'Condition' : 'Type'}>
          <PdfTypePickerField
            label={conditions ? 'Condition' : 'Type'}
            noun={conditions ? 'condition' : 'type'}
            description={
              conditions
                ? 'The takeoff condition: its values apply unless the measurement sets its own.'
                : 'The measurement type: its values apply unless the measurement sets its own.'
            }
            state={typeId}
            options={fields.typeOptions}
            disabled={readOnly}
            hideLabel
            // The own values as the trigger's badge, Update, Save as new and Reset in the list.
            typeOverrides={{
              count: fields.ownFieldCount,
              others:
                typeId.mixed || !typeId.value
                  ? 0
                  : otherMeasurementTypeFollowers(document, typeId.value, ids),
              disabledReason: readOnly ? 'Unlock the selection first.' : null,
              onUpdate: () => run(updateMeasurementTypeFromSelectionMutation(ids)),
              onSaveNew: () => {
                let made: string | null = null
                const refusal = run(
                  makeMeasurementTypeFromSelectionMutation(ids, {
                    onAdded: (id) => (made = id),
                  }),
                )
                if (!refusal && made) onEditType?.(made)
                return refusal
              },
              onReset: () => run(resetMeasurementsToTypeMutation(ids, 'all')),
            }}
            onCommit={(next) => run(setMeasurementsTypeMutation(ids, next))}
            onEdit={onEditType}
          />
        </InspectorSection>
      )}
      <InspectorSection title="Measurement">
        <PdfOutputRow
          label="Label"
          value={fields.labelText.mixed ? 'Mixed' : (fields.labelText.value ?? '')}
          description="What the measurement shows on the page."
        />
        {fields.quantities.map((row) => (
          <PdfOutputRow key={row.key} label={row.label} value={row.value} />
        ))}
        <PdfOutputRow
          label="Scale"
          value={fields.scale.mixed ? 'Mixed' : (fields.scale.value ?? '')}
          description="The measurement's own scale from an imported file, else the scale at its first point: its scale region's, else the page's."
        />
        <PdfOutputRow
          label="Scale from"
          value={fields.scaleSource.mixed ? 'Mixed' : (fields.scaleSource.value ?? '')}
        />
        {fields.notCalibrated && onCalibrate && pageId && (
          <FieldPanelRow title="">
            <Button
              variant="ghost"
              size="xs"
              className="w-full justify-start"
              onClick={() => onCalibrate(pageId)}
            >
              Calibrate…
            </Button>
          </FieldPanelRow>
        )}
        {fields.warning && (
          <FieldNote
            role="status"
            data-measurement-warning=""
            className="flex items-center gap-1.5 text-[var(--severity-warning-fg)]"
          >
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
            {fields.warning}
          </FieldNote>
        )}
      </InspectorSection>
      <InspectorSection title="Appearance">
        <PdfLineStyleField
          disabled={readOnly}
          override={markOf(
            'Line',
            LINE_FIELDS.map((key) => fields[key]),
            // Without a Fill row an unread fill, written by the bar's Opacity, goes with the line.
            fields.fillOpacity ? [] : ['style.fillOpacity'],
          )}
          widthPt={shown(fields.lineWidthMm, lineWidthPt)}
          pattern={fields.linePattern}
          color={fields.strokeColor}
          colorLabel={fields.fillColor ? 'Line color' : 'Color'}
          allowNone
          opacity={{
            percent: opacity.value,
            mixed: opacity.mixed,
            onCommit: (percent) => write({ style: { opacity: opacityOfPercent(percent) } }),
            onCommitWithColor: (strokeColor, percent) =>
              write({ style: { strokeColor, opacity: opacityOfPercent(percent) } }),
          }}
          onCommitWidth={(pt) => write({ style: { lineWidthMm: pt * MM_PER_POINT } })}
          onCommitPattern={(linePattern) => write({ style: { linePattern } })}
          onCommitColor={(strokeColor) => write({ style: { strokeColor } })}
        />
        {fields.fillColor && (
          <PdfColorField
            label="Fill color"
            state={fields.fillColor}
            override={markOf('Fill color', [
              fields.fillColor,
              ...(fields.fillOpacity ? [fields.fillOpacity] : []),
            ])}
            allowNone
            disabled={readOnly}
            {...fillColorSlider}
            onCommit={(fillColor) => write({ style: { fillColor } })}
          />
        )}
        {fields.fillPattern && (
          <PdfFillPatternField
            state={fields.fillPattern.state}
            override={{
              active: fields.fillPattern.overridden === 'all',
              some: fields.fillPattern.overridden === 'some',
              label: 'Pattern',
              from: 'type',
              disabled: readOnly,
              onReset: () => void reset('style.fillPattern'),
            }}
            disabled={readOnly}
            {...fillOpacitySlider}
            onCommit={(fillPattern) => write({ style: { fillPattern } })}
          />
        )}
        {fields.lineEnds && (
          // One End marks shape for both ends and one size (ES4), in the line end popover; one mark
          // over both, whose reset resets both.
          <LineEndPopover
            label="End marks"
            options={END_MARK_OPTIONS}
            shape={fields.lineEnds}
            size={fields.endMarkSize ?? { value: null, mixed: false }}
            autoSizeMm={fields.endMarkSize?.autoMm ?? 0}
            override={markOf('End marks', [
              fields.lineEnds,
              ...(fields.endMarkSize ? [fields.endMarkSize] : []),
            ])}
            disabled={readOnly}
            onCommitShape={(lineEnds) => write({ lineEnds })}
            onCommitSize={(endMarkSizeMm) => write({ endMarkSizeMm })}
          />
        )}
        {fields.justification && (
          <PdfSelectField
            label="Justification"
            description="The face of the band on the drawn path. Changing it keeps the band in place and moves the path; the quantities do not change. A band whose segments differ shows Mixed: choosing a value sets every segment, and the path stays while the band moves."
            state={fields.justification}
            override={mark(fields.justification, 'Justification')}
            options={JUSTIFICATION_OPTIONS}
            gallery={{ columns: 3 }}
            disabled={readOnly}
            onCommit={(justification) =>
              run(setMeasurementsJustificationMutation(fields.bandIds, justification))
            }
          />
        )}
        {fields.countSymbol && (
          <PdfSelectField
            label="Count symbol"
            state={fields.countSymbol}
            override={mark(fields.countSymbol, 'Count symbol')}
            options={SYMBOL_OPTIONS}
            gallery={{ columns: 3 }}
            disabled={readOnly}
            onCommit={(countSymbol) => write({ countSymbol })}
          />
        )}
        {fields.countSizeMm && (
          <PdfPaperLengthField
            label="Symbol size"
            description="On the paper."
            state={fields.countSizeMm}
            override={mark(fields.countSizeMm, 'Symbol size')}
            min={0.1}
            disabled={readOnly}
            onCommit={(countSizeMm) => write({ countSizeMm })}
          />
        )}
        {/*
         * The Label last, as every labelled kind's: the text style in its editor, one mark over
         *             both.
         */}
        <PdfMarkupLabelRow
          document={document}
          markups={document.records.markups.filter((markup) => ids.includes(markup.id))}
          run={run}
          look={{
            family: fields.textFamily,
            sizePt: fields.textSizePt,
            bold: fields.textBold,
            italic: fields.textItalic,
            color: fields.textColor,
            colorNone: FOLLOW_LINE_LABEL,
            ...(lineColor ? { noneColor: lineColor } : {}),
            background: fields.textBackground,
          }}
          lookOverride={markOf(
            'Text',
            TEXT_FIELDS.map((key) => fields[key]),
          )}
          onCommitLook={(patch) => write(measurementLabelLookPatch(patch))}
        />
      </InspectorSection>
      {/* Dimensions: the stale guard of a label without its value (LB4). */}
      {fields.dimensionText?.stale && (
        <PdfDimensionTextSection fields={fields.dimensionText} readOnly={readOnly} run={run} />
      )}
      {fields.lengthFormat && (
        <InspectorSection title="Format">
          <PdfLengthFormatFields
            units={fields.lengthFormat.units}
            unitsOptions={UNITS_OPTIONS}
            precisionUnits={fields.lengthFormat.units.value ?? null}
            precision={fields.lengthFormat.precision}
            fractionFormat={fields.lengthFormat.fractionFormat}
            imperialNotation={fields.lengthFormat.imperialNotation}
            override={(row) => {
              const state = fields.lengthFormat![row]
              return state ? mark(state, FORMAT_ROW_LABELS[row]) : undefined
            }}
            disabled={readOnly}
            onCommitUnits={(units) => write({ length: { units } })}
            onCommit={(length) => write({ length })}
          />
        </InspectorSection>
      )}
      {hasQuantities && (
        <InspectorSection title="Quantities">
          {fields.depthMm && (
            <LengthInput
              context={context}
              label="Thickness"
              description="A real thickness: gives the volume."
              value={fields.depthMm.value ?? undefined}
              mixed={fields.depthMm.mixed}
              override={mark(fields.depthMm, 'Thickness')}
              disabled={readOnly}
              apply={(depthMm) => write({ quantities: { depthMm } })}
            />
          )}
          {fields.deductMm && (
            <LengthInput
              context={context}
              label="Deduct"
              description="Taken off the Height for wall area and volume, such as the slab above a beam."
              value={fields.deductMm.value ?? undefined}
              mixed={fields.deductMm.mixed}
              override={mark(fields.deductMm, 'Deduct')}
              disabled={readOnly}
              apply={(deductMm) => write({ quantities: { deductMm } })}
            />
          )}
          {fields.slopeRad && (
            <PdfTextField
              label="Slope"
              description="A pitch such as 6/12, or an angle; the value is corrected along it."
              state={shown(fields.slopeRad, (radians) =>
                radians ? formatSlope(radians, slopeFormat) : '',
              )}
              override={mark(fields.slopeRad, 'Slope')}
              disabled={readOnly}
              onCommit={(text) => {
                if (!text.trim()) return reset('quantities.slopeRad')
                const parsed = parseSlope(text, slopeFormat)
                return parsed.ok
                  ? write({ quantities: { slopeRad: parsed.radians } })
                  : parsed.error
              }}
            />
          )}
          {fields.wastePercent && (
            <PdfNumberField
              label="Waste"
              description="Added last."
              state={fields.wastePercent}
              override={mark(fields.wastePercent, 'Waste')}
              unit="%"
              min={0}
              step={1}
              disabled={readOnly}
              onCommit={(wastePercent) => write({ quantities: { wastePercent } })}
            />
          )}
          {fields.perimeterFrom && (
            <PdfSelectField
              label="Perimeter from"
              description="Which loop lengths the perimeter quantity counts: Outer (outlines of filled parts), Inner (holes) or Total."
              state={fields.perimeterFrom}
              override={mark(fields.perimeterFrom, 'Perimeter from')}
              options={PERIMETER_FROM_OPTIONS}
              gallery={{ columns: 3 }}
              disabled={readOnly}
              onCommit={(perimeterFrom) => write({ quantities: { perimeterFrom } })}
            />
          )}
          {holeFields}
        </InspectorSection>
      )}
    </>
  )
}

/**
 * The page section's scale (plan "Resolving a scale"): the page scale, or "Not calibrated", the
 * page's scale regions, and Calibrate.
 */
export function PdfPageScaleRows({
  document,
  pageId,
  onCalibrate,
}: {
  document: Pick<PdfDocument, 'records'>
  pageId: string
  /** Opens Calibrate (Choose a scale) for the page. */
  onCalibrate?: (pageId: string) => void
}) {
  const state = pageScaleState(document, pageId)
  return (
    <>
      <PdfOutputRow
        label="Scale"
        value={state.pageScale}
        description="The page scale: measurements outside a scale region use it."
      />
      {state.regions.map((region) => (
        <PdfOutputRow key={region.id} label={region.name} value={region.scale} />
      ))}
      {onCalibrate && (
        <FieldPanelRow title="">
          <Button
            variant="ghost"
            size="xs"
            className="w-full justify-start"
            onClick={() => onCalibrate(pageId)}
          >
            {state.calibrated ? 'Calibrate…' : 'Calibrate this page…'}
          </Button>
        </FieldPanelRow>
      )}
    </>
  )
}
