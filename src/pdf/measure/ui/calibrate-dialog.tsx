/**
 * The Calibrate dialog: as the underlay's "Scale by two points". Opened by Calibrate's two picks,
 * by Scale region's drawn outline, by Choose a scale and by Recalibrate in the Scales dialog
 * (`PdfCalibrateDialogRequest`).
 *
 * - **Scale by**: Two points (the real length between the picked points, `LengthInput` in the
 *   scale's units) or Scale: the Scale list (`../scale-list`: Suggested, Recent, `SCALE_PRESETS`
 *   with the current unit family first, Custom… with a typed scale such as 1″ = 15′ or 1:75).
 *   Two points without picked points closes the dialog and starts Calibrate
 *   (`onCalibrateByPoints`); its two picks open the dialog again with them.
 * - **Units and precision** of this scale (M3): length units and precision, area and volume units.
 * - **Apply to**: the page picker (`src/pdf/app/page-picker.tsx`): This page, Selected pages, All
 *   pages or Pages… (the sheet picker); for a region, the regions of the same name on those pages.
 *   A new region has a Name instead.
 *
 * - **Save this scale**: adds the scale shown, with its units, to the PDF's saved scales (the Scale
 *   list's Saved group) in its own undo step; the dialog stays open. A scale already saved offers
 *   **Remove from saved** instead.
 *
 * Submit runs one command (`calibrateDialogMutation`): every page or region it changes in one undo
 * step. WIRING for `P3-o`: `run={(mutate) => pdfCommandRefusal(session.run(activeId, mutate))}`.
 */
import { useMemo, useRef, useState } from 'react'
import { Button } from '../../../ui/components/button'
import { FieldInputAdapter } from '../../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'
import { LengthInput } from '../../../ui/length-input'
import type { MeasurementContext } from '../../../ui/measurement-field'
import type { LengthUnits, UnitFamily } from '../../../units/length'
import { PdfPagePicker } from '../../app/page-picker'
import { removeSavedScalesMutation, saveScaleMutation } from '../../commands/saved-scales'
import type { PdfApplyTo } from '../../commands/calibrations'
import type { PdfRunCommand } from '../../inspector/run-command'
import type { PdfAreaUnit, PdfVolumeUnit } from '../../model/calibration'
import type { PdfDocument } from '../../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../../settings/dialog-parts'
import { measureLengthFormat } from '../format'
import { CUSTOM_SCALE_KEY, type PdfScaleSuggestion, presetKey, scaleListEntry } from '../scale-list'
import {
  areaUnitOptions,
  type CalibrateDialogSetup,
  type CalibrateDialogValues,
  calibrateDialogMutation,
  calibrateDialogSetup,
  decimalsOptions,
  dialogPageIds,
  dialogSavedScale,
  dialogScalePreview,
  formatUnits,
  formatWithPrecision,
  formatWithUnits,
  type PdfCalibrateDialogRequest,
  precisionOptions,
  precisionValue,
  valuesForEntry,
  unitsOptions,
  volumeUnitOptions,
} from './calibrate-model'

export interface PdfCalibrateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  /** What to calibrate; null closes the dialog's contents. */
  request: PdfCalibrateDialogRequest | null
  run: PdfRunCommand
  /** The unit family of a first scale (the PDF app's display units: in → imperial). */
  defaultFamily?: UnitFamily
  /** The Suggested rows of the request's page (S3). */
  suggestions?: readonly PdfScaleSuggestion[]
  /**
   * A scale was set from the list or typed (not by two points), on these pages: the app's
   * reduced-print check (S4).
   */
  onScaleChosen?: (pageIds: readonly string[]) => void
  /** The Pages panel's selection (Apply to: Selected pages). */
  selectedPageIds?: readonly string[]
  /**
   * Scale by Two points without picked points: the dialog closes and the app starts Calibrate on
   * the dialog's Apply to (and the pages its Selected pages names); the two picks open the dialog
   * again with them. Absent: Two points only with points.
   */
  onCalibrateByPoints?: (applyTo: PdfApplyTo, selectedPageIds: readonly string[] | null) => void
}

export function PdfCalibrateDialog(props: PdfCalibrateDialogProps) {
  const opened =
    props.request &&
    calibrateDialogSetup(props.document, props.request, props.defaultFamily, props.suggestions)
  const setup = opened?.ok ? opened.setup : null
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={setup?.title ?? 'Calibrate'}
      description={setup?.description ?? 'Set the scale measurements take.'}
    >
      {props.open && opened && !opened.ok && (
        <PdfDialogActions
          error={opened.error}
          cancelLabel="Close"
          onCancel={() => props.onOpenChange(false)}
        />
      )}
      {props.open && setup && <CalibrateContents {...props} setup={setup} />}
    </PdfDialog>
  )
}

function CalibrateContents({
  document,
  run,
  onOpenChange,
  onScaleChosen,
  onCalibrateByPoints,
  selectedPageIds = [],
  setup,
}: PdfCalibrateDialogProps & { setup: CalibrateDialogSetup }) {
  const [values, setValues] = useState<CalibrateDialogValues>(setup.initial)
  const selected = setup.selectedPageIds ?? selectedPageIds
  const [error, setError] = useState<string | null>(null)
  // The real length as last committed: a submit by Enter can run before the state update shows.
  const realMm = useRef(setup.initial.realMm)
  const update = (patch: Partial<CalibrateDialogValues>) => {
    setValues((current) => ({ ...current, ...patch }))
    setError(null)
  }
  const format = values.format
  const units = formatUnits(format)
  const context = useMemo<MeasurementContext>(
    () => ({
      preferences: measureLengthFormat(format),
      revisionId: document.revisionId,
      isStale: (base) => base.revisionId !== document.revisionId,
    }),
    [format, document.revisionId],
  )
  const preview = dialogScalePreview(setup, values)
  const saveable = dialogSavedScale(document, setup, values)
  const toggleSaved = () => {
    if (!saveable) return
    setError(
      run(
        saveable.savedId
          ? removeSavedScalesMutation([saveable.savedId])
          : saveScaleMutation({ ratio: saveable.ratio, format: saveable.format }),
      ),
    )
  }
  // A new region keeps its drawn outline only while the dialog is open: no picking from it.
  const pickPoints =
    !setup.points && setup.target.kind !== 'new-region' ? onCalibrateByPoints : undefined
  const pageLabel = document.pages.find((page) => page.id === setup.pageId)?.label ?? ''

  const submit = () => {
    const applied: CalibrateDialogValues = { ...values, realMm: realMm.current }
    const built = calibrateDialogMutation(document, setup, applied, selected)
    if (!built.ok) {
      setError(built.error)
      return
    }
    const refusal = run(built.mutation)
    setError(refusal)
    if (refusal) return
    onOpenChange(false)
    if (applied.method !== 'points' && setup.target.kind !== 'new-region') {
      const pages = dialogPageIds(document, setup, applied, selected)
      if (pages.ok) onScaleChosen?.(pages.pageIds)
    } else if (applied.method !== 'points') onScaleChosen?.([setup.pageId])
  }

  return (
    <>
      <PdfDialogBody>
        <FieldPanel orientation="horizontal" defaultLabelWidth={120} className="px-1.5 py-0.5">
          {setup.target.kind === 'new-region' && (
            <FieldPanelRow title="Name" description="Unique on its page.">
              <FieldInputAdapter
                aria-label="Region name"
                value={values.regionName}
                onChange={(event) => update({ regionName: event.target.value })}
                onFocus={(event) => event.target.select()}
              />
            </FieldPanelRow>
          )}
          <FieldPanelRow title="Scale by">
            <FieldInputAdapter
              kind="select"
              aria-label="Scale by"
              value={values.method === 'points' ? 'points' : 'preset'}
              onValueChange={(method) => {
                if (method === 'points' && pickPoints) {
                  onOpenChange(false)
                  pickPoints(values.applyTo, setup.selectedPageIds)
                  return
                }
                update({ method: method === 'points' && setup.points ? 'points' : 'preset' })
              }}
            >
              {(setup.points || pickPoints) && <option value="points">Two points</option>}
              <option value="preset">Scale</option>
            </FieldInputAdapter>
          </FieldPanelRow>
          {values.method === 'points' ? (
            <LengthInput
              key={units}
              context={context}
              label="Real length"
              description="The real length between the two picked points."
              value={values.realMm ?? undefined}
              apply={(mm) => {
                realMm.current = mm
                update({ realMm: mm })
                return null
              }}
            />
          ) : (
            <>
              <FieldPanelRow title="Scale">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Scale"
                  value={values.method === 'custom' ? CUSTOM_SCALE_KEY : presetKey(values.presetId)}
                  onValueChange={(key) => {
                    const entry = scaleListEntry(setup.scaleList, key)
                    if (entry) update(valuesForEntry(values, entry))
                  }}
                >
                  {setup.scaleList.flatMap((section, index) => [
                    ...(section.label
                      ? [
                          <option key={`section:${index}`} value={`section:${index}`} disabled>
                            {section.label}
                          </option>,
                        ]
                      : []),
                    ...section.entries.map((entry) => (
                      <option key={entry.key} value={entry.key}>
                        {entry.kind === 'suggested'
                          ? `${entry.label} (${entry.note})`
                          : entry.label}
                      </option>
                    )),
                  ])}
                </FieldInputAdapter>
              </FieldPanelRow>
              {values.method === 'custom' && (
                <FieldPanelRow title="Custom scale" description="Such as 1″ = 15′ or 1:75.">
                  <FieldInputAdapter
                    aria-label="Custom scale"
                    placeholder="1″ = 15′"
                    value={values.customText}
                    onChange={(event) => update({ customText: event.target.value })}
                    onFocus={(event) => event.target.select()}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      submit()
                    }}
                  />
                </FieldPanelRow>
              )}
            </>
          )}
          <FieldPanelRow title="Units">
            <FieldInputAdapter
              kind="select"
              aria-label="Units"
              value={units}
              onValueChange={(next) =>
                update({ format: formatWithUnits(format, next as LengthUnits) })
              }
            >
              {unitsOptions().map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Precision">
            <FieldInputAdapter
              kind="select"
              aria-label="Precision"
              value={precisionValue(format)}
              onValueChange={(next) => update({ format: formatWithPrecision(format, next) })}
            >
              {precisionOptions(format).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <FieldPanelRow title="Area">
            <div className="flex w-full min-w-0 gap-2">
              <FieldInputAdapter
                kind="select"
                aria-label="Area unit"
                className="w-auto shrink-0"
                value={format.areaUnit}
                onValueChange={(areaUnit) =>
                  update({ format: { ...format, areaUnit: areaUnit as PdfAreaUnit } })
                }
              >
                {areaUnitOptions().map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </FieldInputAdapter>
              <FieldInputAdapter
                kind="select"
                aria-label="Area decimals"
                className="min-w-0 flex-1"
                value={String(format.areaDecimals)}
                onValueChange={(next) => update({ format: { ...format, areaDecimals: +next } })}
              >
                {decimalsOptions().map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </FieldInputAdapter>
            </div>
          </FieldPanelRow>
          <FieldPanelRow title="Volume">
            <div className="flex w-full min-w-0 gap-2">
              <FieldInputAdapter
                kind="select"
                aria-label="Volume unit"
                className="w-auto shrink-0"
                value={format.volumeUnit}
                onValueChange={(volumeUnit) =>
                  update({ format: { ...format, volumeUnit: volumeUnit as PdfVolumeUnit } })
                }
              >
                {volumeUnitOptions().map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </FieldInputAdapter>
              <FieldInputAdapter
                kind="select"
                aria-label="Volume decimals"
                className="min-w-0 flex-1"
                value={String(format.volumeDecimals)}
                onValueChange={(next) => update({ format: { ...format, volumeDecimals: +next } })}
              >
                {decimalsOptions().map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </FieldInputAdapter>
            </div>
          </FieldPanelRow>
          {setup.canApplyToPages && (
            <FieldPanelRow
              title="Apply to"
              description={
                setup.target.kind === 'region'
                  ? `The regions named ${setup.target.name} on these pages.`
                  : undefined
              }
            >
              <PdfPagePicker
                value={values.applyTo}
                onChange={(applyTo) => update({ applyTo })}
                selectedCount={selected.length}
                selectedPageIds={selected}
                currentLabel={pageLabel}
              />
            </FieldPanelRow>
          )}
        </FieldPanel>
        <div className="flex items-center justify-between gap-2">
          <p className="muted text-xs" role="status" data-testid="pdf-calibrate-scale">
            {preview
              ? `Scale: ${preview}`
              : values.method === 'custom'
                ? 'Type a scale such as 1″ = 15′ or 1:75.'
                : 'Enter the real length to see the scale.'}
          </p>
          <Button
            variant="ghost"
            size="sm"
            disabled={!saveable}
            title={
              saveable?.savedId
                ? 'Remove this scale from the Scale list’s Saved group.'
                : 'Add this scale and its units to the Scale list’s Saved group.'
            }
            onClick={toggleSaved}
          >
            {saveable?.savedId ? 'Remove from saved' : 'Save this scale'}
          </Button>
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel={setup.target.kind === 'new-region' ? 'Add region' : 'Calibrate'}
        onSubmit={submit}
      />
    </>
  )
}
