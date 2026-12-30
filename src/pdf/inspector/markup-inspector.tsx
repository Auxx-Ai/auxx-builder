/**
 * The PDF Inspector's markup sections (PDF-2 brief, P2-k): Appearance, Text, Review and, for one
 * markup, Comments, over the selected markups. Several markups show Mixed where they differ; an
 * edit is one undoable command over every selected markup that has the field, and untouched fields
 * write nothing (`updateMarkupsMutation`). A locked markup refuses every edit but Unlock.
 * Appearance starts with the Line row (width, pattern, color); the subject and the lock are in the
 * Inspector's header (`markup-header.tsx`).
 *
 * Markup groups (P4-f) add the Group section (`group-section.tsx`) before Review.
 *
 * Links (P5-d) add the Link section (`link-section.tsx`) with Edit link and their own Appearance
 * group; a selection of links only has no Appearance section. Zones add the Zone section (Set,
 * Name, Color; `zone-section.tsx`) and have no Appearance section either.
 *
 * One text box or callout has a Leaders row: how many leaders it has and **Add leader**, which
 * starts the app's Add leader run (`onAddLeader`).
 *
 * Pen and highlighter strokes have a Smoothing slider: their saved Smoothing (Mixed for several),
 * re-smoothed from the points as drawn, one step per commit.
 *
 * Measurements (P3-n) add the Measurement section (`measurement-section.tsx`), which holds their
 * appearance with override marks; the Appearance section is shown only while other markups are
 * selected too. A measurement's style and subject are own values over its type, so an edit reaching
 * measurements writes them through `setMeasurementOverridesMutation` in the same step.
 *
 * WIRING for `P2-m`: `pdf-inspector.tsx` renders `PdfMarkupInspector` instead of the document
 * sections while markups are selected (ids from the `P2-g` selection store), and passes
 * `PdfMarkupLockBar` as the dock panel's `overlay` while a selected markup is locked.
 */
import { Lock, LockOpen } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useStableProps } from '../../ui/lib/stable-props'
import { Button } from '../../ui/components/button'
import { IconButton } from '../../ui/components/icon-button'
import { FieldPanelRow } from '../../ui/field-panel'
import { InspectorSection } from '../../ui/inspector-section'
import { LengthInput } from '../../ui/length-input'
import { type PdfMarkupPatch, updateMarkupsMutation } from '../commands/markups'
import {
  isFreehandMarkup,
  setStrokeSmoothingMutation,
  strokeSmoothingState,
} from '../commands/stroke-smoothing'
import type { PdfDisplayUnits } from '../app/format'
import type { PdfDocument } from '../model/document'
import { PDF_TEXT_MARKUP_VARIANTS } from '../model/markup'
import { type PdfAuthorStore, pdfAuthorStore } from '../settings/author'
import { usePdfAuthor } from '../settings/use-pdf-author'
import { PdfMarkupCommentsSection } from './comments-section'
import { splitMeasurementWrite } from './measurement-write'
import { PdfArrangeRow } from './arrange-row'
import { PdfGroupSection } from './group-section'
import type { PdfImageMarkup } from '../commands/image'
import { PdfImageSection, type PdfImageSectionPort } from './image-section'
import { PdfSnapshotSection } from '../snapshot-colors/snapshot-section'
import { PdfLinkSection } from './link-section'
import {
  LineEndPopover,
  PdfCheckboxField,
  PdfColorField,
  PdfFillPatternField,
  PdfLineStyleField,
  PdfOutputRow,
  PdfPercentSliderField,
  PdfSelectField,
} from './fields'
import { lineEndOptions } from './line-end-samples'
import { picturedOptions } from './pictured-options'
import {
  fillOpacityPatch,
  formatMarkupTime,
  lineOpacityPatch,
  lineWidthPatch,
  lineWidthPt,
  markupFieldStates,
  opacityPatch,
  opacityPercent,
  type PdfFieldState,
  selectedMarkups,
  TEXT_MARKUP_VARIANT_LABELS,
} from './markup-fields'
import { pdfMeasurementContext } from './measurement-context'
import { countPointFieldStates } from './count-point-fields'
import { markupHoldsHoleFields, PdfHoleFieldRows } from './hole-field-rows'
import { PdfCountPointSection } from './count-point-section'
import { blankEdgeLengths } from './edge-fields'
import { PdfEdgeSection } from './edge-section'
import type { PdfEdgeRef } from '../model/edge-tags'
import { pageGridsVersion } from '../measure/page-grids'
import type { PdfMarkup } from '../model/markup'
import { blankDrawnFieldRows, fieldRowsForSelection, fieldRowsLength } from './field-rows'
import { PdfFieldsSection } from './field-section'
import { PdfHostSection } from './input-section'
import { markupInspectorStates, markupInspectorStatesKey } from './markup-inspector-states'
import { blankMeasurementFieldStates, measurementIds } from './measurement-fields'
import { PdfMeasurementSection } from './measurement-section'
import { PdfGuideSection } from '../guides/guide-section'
import type { PdfRunCommand } from './run-command'
import { hasTextFields, PdfTextSection } from './text-section'
import { zoneFieldStates } from './zone-fields'
import { PdfZoneSection } from './zone-section'
import { PdfMarkupLabelRow } from './label-field'
import { labelFontFieldStates, labelFontLook } from '../markup-types/label-font-fields'
import { setMarkupsLabelFontMutation } from '../commands/label'
import { PDF_LABELED_PLAIN_KINDS } from '../model/label-text'
import { useActiveRichTextEditor } from '../../ui/rich-text-field'
import { markupTypeOverride } from '../markup-types/fields'
import { PdfMarkupTypeSection } from '../markup-types/type-section'
import { noteAddable, noteFieldStates } from './note-fields'
import { PdfAddNoteSection, PdfNoteSection } from './note-section'

export interface PdfMarkupInspectorProps {
  document: PdfDocument
  /** The selected markups (the selection store's ids; unknown ids are skipped). */
  markupIds: readonly string[]
  run: PdfRunCommand
  /**
   * A command without an undo step (`NOTE_POPUP_OPEN_COMMIT`): the Note section's Open switch;
   * absent: `run`.
   */
  runWithoutUndo?: PdfRunCommand
  /** The frame's units, for the cloud arc length. */
  units: PdfDisplayUnits
  authorStore?: PdfAuthorStore
  /** Opens Calibrate (Choose a scale) for a page, offered while a measurement is not calibrated. */
  onCalibrate?: (pageId: string) => void
  /** Opens the measurement types dialog on a type. */
  onEditType?: (typeId: string) => void
  /**
   * The text box or callout whose text is being edited in place: while it is the one selected
   * markup, the Text section edits the selected characters through the open editor.
   */
  editingTextMarkupId?: string | null
  /** Opens the link dialog for a selected link (Edit link, P5-d). */
  onEditLink?: (markupId: string) => void
  /**
   * Opens the Fields dialog on a field (the Fields, Edges and Zone sections' Edit fields…).
   */
  onEditCategories?: (fieldId: string) => void
  /** The image commands and file sizes of the Image section. */
  image?: PdfImageSectionPort
  /** Opens Colors… on the selected snapshots. */
  onSnapshotColors?: () => void
  /** The selected count's selected points (the grip selection): the Count section's Mark and Rotation. */
  selectedCountPoints?: readonly number[]
  /** The selected area's selected holes, by loop (HF15): the rows of its holes fields. */
  selectedHoles?: readonly number[]
  /** The selected edges of the one selected area, perimeter or Linear. */
  selectedEdges?: readonly PdfEdgeRef[]
  /** Starts Add leader on the one selected text box or callout (L6); absent: no button. */
  onAddLeader?: () => void
  /**
   * The markups are a detail board's: a board has no markup layers, statuses or groups, so the
   * Status and Layer rows and the Group section are not shown.
   */
  board?: boolean
  /** Opens the Comments view (the Comments section's View all; PDF comments plan, C7). */
  onViewAllComments?: () => void
  /**
   * What the drawing decides reads blank, as Edit sketch's sketch is invalid: Measurement, the
   * measures under Fields, the edge lengths.
   */
  blankMeasures?: boolean
}

const options = picturedOptions

const LINE_START_OPTIONS = lineEndOptions('start')
const LINE_END_OPTIONS = lineEndOptions('end')
/** A size field's state where none was read: Auto. */
const AUTO_SIZE: PdfFieldState<number | null> = { value: null, mixed: false }
const VARIANT_OPTIONS = options(PDF_TEXT_MARKUP_VARIANTS, TEXT_MARKUP_VARIANT_LABELS, 'text-markup')

const leaderCountText = (count: number): string =>
  count === 0 ? 'None' : count === 1 ? '1 leader' : `${count} leaders`

/** A state mapped through `map` (Mixed stays Mixed). */
const mapped = <V, W>(state: PdfFieldState<V>, map: (value: V) => W): PdfFieldState<W> =>
  state.mixed || state.value === undefined
    ? { value: undefined, mixed: state.mixed }
    : { value: map(state.value), mixed: false }

/**
 * F19: the Fields of the selected takeoff objects, or of their picked items or edges. Their rows are
 * made again only for a new document or selection, so a render of the Inspector for anything else
 * leaves the rows as they are (`PdfFieldRowsView`).
 */
function PdfMarkupFieldsSection(props: {
  document: PdfDocument
  markups: readonly PdfMarkup[]
  selectedCountPoints: readonly number[]
  selectedEdges: readonly PdfEdgeRef[]
  run: PdfRunCommand
  onEditFields?: (fieldId: string) => void
  blankMeasures: boolean
}) {
  const { document, run, onEditFields, blankMeasures } = props
  const { markups, selectedCountPoints, selectedEdges } = useStableProps({
    markups: props.markups,
    selectedCountPoints: props.selectedCountPoints,
    selectedEdges: props.selectedEdges,
  })
  const rows = useMemo(
    () => {
      const made = fieldRowsForSelection(document, markups, selectedCountPoints, selectedEdges)
      return made && blankMeasures ? blankDrawnFieldRows(made) : made
    },
    // A page's grid rounds what a measure reads, and arrives when the page is read.
    [document, markups, selectedCountPoints, selectedEdges, blankMeasures, pageGridsVersion()],
  )
  const length = useMemo(() => rows && fieldRowsLength(document, rows), [document, rows])
  if (!rows || !length) return null
  return (
    <PdfFieldsSection
      document={document}
      rows={rows}
      length={length}
      run={run}
      {...(onEditFields ? { onEditFields } : {})}
    />
  )
}

export function PdfMarkupInspector({
  document,
  markupIds,
  run,
  runWithoutUndo,
  units,
  authorStore = pdfAuthorStore(),
  onCalibrate,
  onEditType,
  editingTextMarkupId = null,
  onEditLink,
  onEditCategories,
  image,
  onSnapshotColors,
  selectedCountPoints = [],
  selectedHoles = [],
  selectedEdges = [],
  onAddLeader,
  board = false,
  onViewAllComments,
  blankMeasures = false,
}: PdfMarkupInspectorProps) {
  const { name: savedAuthor } = usePdfAuthor(authorStore)
  const editor = useActiveRichTextEditor()
  // The note whose text is open in the Note section's field (its editor then formats it).
  const [noteEditingId, setNoteEditingId] = useState<string | null>(null)
  // New arrays of the same ids from the app's renders leave these as they are.
  const picks = useStableProps({ markupIds, selectedEdges })
  const markups = useMemo(
    () => selectedMarkups(document, picks.markupIds),
    [document, picks.markupIds],
  )
  const statesKey = markupInspectorStatesKey(document, markups, picks.selectedEdges, board)
  const states = useMemo(
    () => markupInspectorStates(document, markups, picks.selectedEdges, board),
    statesKey,
  )
  const fields = markupFieldStates(markups)
  if (!fields) return <p className="panel-empty">No markup selected</p>
  const ids = markups.map((markup) => markup.id)
  const { measured: measuredNow, edges: edgesNow, host, typed } = states
  const measured =
    measuredNow && blankMeasures ? blankMeasurementFieldStates(measuredNow) : measuredNow
  const measuredIds = measurementIds(markups)
  const countPoints = countPointFieldStates(document, markups, selectedCountPoints)
  // The edges of areas, perimeters and Linears, picked or all.
  const edges = edgesNow && blankMeasures ? blankEdgeLengths(edgesNow) : edgesNow
  // Markup types: the Type section and the rows' override marks.
  const own = (fields: Parameters<typeof markupTypeOverride>[1], label: string) =>
    markupTypeOverride(typed, fields, label, run)
  const write = (patch: PdfMarkupPatch) =>
    run(
      measuredIds.length
        ? splitMeasurementWrite(ids, measuredIds, patch)
        : updateMarkupsMutation(ids, patch),
    )
  const readOnly = fields.anyLocked
  // The Smoothing of pen and highlighter strokes, as Opacity.
  const smoothing = strokeSmoothingState(markups)
  const statusOptions = document.markupStatuses.map((status) => ({
    value: status.id,
    label: status.name,
  }))
  const layerOptions = document.layers.map((layer) => ({
    value: layer.id,
    label: layer.name,
  }))
  const showText = (value: string | undefined, mixed: boolean) => (mixed ? 'Mixed' : (value ?? ''))
  const context = pdfMeasurementContext(document, units)
  const single = markups.length === 1 ? markups[0] : null
  const links = markups.filter((markup) => markup.kind === 'link')
  const onlyLinks = links.length === markups.length
  // Zones (A7): the Zone section holds their color; they have no Appearance of their own.
  const zones = zoneFieldStates(document, markups)
  const plainLabelled = markups.every((markup) =>
    (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(markup.kind),
  )
  // The label font of labelled plain markups, and of zones (schema 56).
  const labelFonts =
    plainLabelled || markups.every((markup) => markup.kind === 'zone')
      ? labelFontFieldStates(markups)
      : null
  const onlyZonesOrLinks = markups.every(
    (markup) => markup.kind === 'link' || markup.kind === 'zone',
  )
  // Each color's popover holds its own opacity: the line color's `opacity`, the fill color's
  // `fillOpacity`; a markup without either keeps the Opacity row. Notes: the Note section first;
  // when every selected markup is or carries a note, the Text section follows it.
  const notes = noteFieldStates(markups)
  const addNoteId = noteAddable(markups)
  const notesOnly = !!notes && notes.ids.length === markups.length
  const textSection = hasTextFields(fields) && (
    <PdfTextSection
      fields={fields}
      readOnly={readOnly}
      write={write}
      editor={
        editor && single && (single.id === editingTextMarkupId || single.id === noteEditingId)
          ? editor
          : null
      }
      override={own(['font'], 'Text')}
      verticalAlignOverride={own(['verticalAlign'], 'Vertical alignment')}
      paddingOverride={own(['paddingMm'], 'Padding')}
    />
  )
  const opacityState = mapped(fields.opacity, opacityPercent)
  const fillOpacityState = fields.fillOpacity && mapped(fields.fillOpacity, opacityPercent)
  const fillOpacityEdit = fillOpacityState && {
    percent: fillOpacityState.value,
    mixed: fillOpacityState.mixed,
    onCommit: (percent: number) => write(fillOpacityPatch(percent)),
  }
  const fillOpacitySlider = fillOpacityEdit ? { opacity: fillOpacityEdit } : {}
  // The Fill color's slider writes a typed `#rrggbbaa` with its color (the Pattern's color is
  // another one).
  const fillColorSlider = fillOpacityEdit
    ? {
        opacity: {
          ...fillOpacityEdit,
          onCommitWithColor: (fillColor: string, percent: number) =>
            write({ style: { fillColor, ...fillOpacityPatch(percent).style } }),
        },
      }
    : {}
  const hasAppearance = !measured?.onlyMeasurements && !onlyLinks && !onlyZonesOrLinks
  // A selection of notes (or text markups carrying one) keeps its appearance in the Note section.
  const appearanceRows = (
    <>
      <PdfLineStyleField
        disabled={readOnly}
        // Each mark resets its own opacity; without a Fill row an unread fill goes with the line.
        override={own(
          [
            'lineWidthMm',
            'linePattern',
            'strokeColor',
            'opacity',
            ...(fields.fillColor ? [] : (['fillOpacity'] as const)),
          ],
          'Line',
        )}
        widthPt={fields.lineWidthMm && mapped(fields.lineWidthMm, lineWidthPt)}
        pattern={fields.linePattern}
        color={fields.strokeColor}
        colorLabel={fields.fillColor ? 'Line color' : 'Color'}
        allowNone={fields.strokeMayBeNone}
        opacity={{
          percent: opacityState.value,
          mixed: opacityState.mixed,
          onCommit: (percent) => write(lineOpacityPatch(percent)),
          onCommitWithColor: (strokeColor, percent) =>
            write({ style: { strokeColor, ...lineOpacityPatch(percent).style } }),
        }}
        onCommitWidth={(pt) => write(lineWidthPatch(pt))}
        onCommitPattern={(linePattern) => write({ style: { linePattern } })}
        onCommitColor={(strokeColor) => write({ style: { strokeColor } })}
      />
      {fields.fillColor && (
        <PdfColorField
          label="Fill color"
          state={fields.fillColor}
          override={own(['fillColor', 'fillOpacity'], 'Fill color')}
          allowNone
          disabled={readOnly}
          {...fillColorSlider}
          onCommit={(fillColor) => write({ style: { fillColor } })}
        />
      )}
      {fields.fillPattern && (
        <PdfFillPatternField
          state={fields.fillPattern}
          override={own(['fillPattern'], 'Pattern')}
          disabled={readOnly}
          {...fillOpacitySlider}
          onCommit={(fillPattern) => write({ style: { fillPattern } })}
        />
      )}
      {!fields.strokeColor && !fields.fillColor && (
        <PdfPercentSliderField
          label="Opacity"
          state={opacityState}
          disabled={readOnly}
          onCommit={(percent) => write(opacityPatch(percent))}
        />
      )}
      {fields.lineStart && (
        <LineEndPopover
          label="Start"
          description="The shape at the line's first point, and its size (empty is Auto)."
          shape={fields.lineStart}
          size={fields.lineStartSize ?? AUTO_SIZE}
          autoSizeMm={fields.lineEndAutoSizeMm}
          override={own(['lineEnds', 'endSizesMm'], 'Line ends')}
          options={LINE_START_OPTIONS}
          disabled={readOnly}
          onCommitShape={(lineStart) => write({ geometry: { lineStart } })}
          onCommitSize={(startSizeMm) => write({ geometry: { startSizeMm } })}
        />
      )}
      {fields.lineEnd && (
        <LineEndPopover
          label="End"
          description="The shape at the line's last point, and its size (empty is Auto)."
          shape={fields.lineEnd}
          size={fields.lineEndSize ?? AUTO_SIZE}
          autoSizeMm={fields.lineEndAutoSizeMm}
          override={own(['lineEnds', 'endSizesMm', 'leaderEnd', 'leaderEndSizeMm'], 'Line ends')}
          options={LINE_END_OPTIONS}
          disabled={readOnly}
          onCommitShape={(lineEnd) => write({ geometry: { lineEnd } })}
          onCommitSize={(endSizeMm) => write({ geometry: { endSizeMm } })}
        />
      )}
      {single && (single.kind === 'text-box' || single.kind === 'callout') && (
        <FieldPanelRow
          title="Leaders"
          description="Lines from the box's sides to what it points at. ⇧-click a tip to delete its leader."
        >
          <div className="flex min-w-0 items-center gap-1 px-1">
            <output aria-label="Leaders" className="min-w-0 flex-1 truncate px-1 text-xs">
              {leaderCountText(single.geometry.leaders.flatMap((branch) => branch.tips).length)}
            </output>
            {onAddLeader && (
              <Button
                variant="ghost"
                size="xs"
                data-testid="pdf-add-leader"
                disabled={readOnly}
                onClick={onAddLeader}
              >
                Add leader
              </Button>
            )}
          </div>
        </FieldPanelRow>
      )}
      {fields.cloudy && (
        <PdfCheckboxField
          label="Cloudy"
          description="Draw the outline as a cloud."
          state={fields.cloudy}
          override={own(['cloudy'], 'Cloudy')}
          disabled={readOnly}
          onCommit={(cloudy) => write({ geometry: { cloudy } })}
        />
      )}
      {fields.arcLengthMm && (
        <LengthInput
          context={context}
          measure="paper"
          paperUnits={units}
          label="Arc length"
          description="The chord of one scallop of the cloud, on the page."
          value={fields.arcLengthMm.value}
          mixed={fields.arcLengthMm.mixed}
          override={own(['arcLengthMm'], 'Arc length')}
          disabled={readOnly}
          apply={(arcLengthMm) => write({ geometry: { arcLengthMm } })}
        />
      )}
      {fields.variant && (
        <PdfSelectField
          label="Type"
          state={fields.variant}
          override={own(['variant'], 'Type')}
          options={VARIANT_OPTIONS}
          gallery={{ columns: 3 }}
          disabled={readOnly}
          onCommit={(variant) => write({ geometry: { variant } })}
        />
      )}
      {smoothing && (
        <PdfPercentSliderField
          label="Smoothing"
          description="How much the pen strokes are smoothed, from the points as drawn: 0 as drawn, 100 the smoothest."
          state={smoothing}
          unit=""
          disabled={readOnly}
          onCommit={(value) =>
            run(
              setStrokeSmoothingMutation(
                markups.filter(isFreehandMarkup).map((markup) => markup.id),
                value,
              ),
            )
          }
        />
      )}
      {/*
       * Lines, arrows, polylines and closed shapes take a label, with its font in the row's
       *           editor: one mark for text and font.
       */}
      {plainLabelled && (
        <PdfMarkupLabelRow
          document={document}
          markups={markups}
          run={run}
          {...(labelFonts ? { look: labelFontLook(labelFonts, markups[0], document) } : {})}
          lookOverride={own(['labelFont'], 'Label font')}
          onCommitLook={(patch) => run(setMarkupsLabelFontMutation(ids, patch))}
        />
      )}
    </>
  )
  return (
    <>
      {/* The markup type first, above the Note section. */}
      {typed && (
        <PdfMarkupTypeSection
          document={document}
          states={typed}
          run={run}
          {...(onEditType ? { onEditType } : {})}
        />
      )}
      {notes && (
        <PdfNoteSection
          key={markupIds.join('\n')}
          fields={notes}
          readOnly={readOnly}
          run={run}
          {...(runWithoutUndo ? { runWithoutUndo } : {})}
          onEditing={setNoteEditingId}
        >
          {hasAppearance && notesOnly && appearanceRows}
        </PdfNoteSection>
      )}
      {addNoteId && <PdfAddNoteSection markupId={addNoteId} readOnly={readOnly} run={run} />}
      {notesOnly && textSection}
      {measured && (
        <PdfMeasurementSection
          document={document}
          fields={measured}
          ids={measuredIds}
          run={run}
          onCalibrate={onCalibrate}
          pageId={markups.find((markup) => measuredIds.includes(markup.id))?.pageId}
          onEditType={onEditType}
          holeFields={
            markups.length === 1 && markupHoldsHoleFields(document, markups[0]) ? (
              <PdfHoleFieldRows
                document={document}
                markup={markups[0]}
                selectedHoles={selectedHoles}
                run={run}
                {...(onEditCategories ? { onEditFields: onEditCategories } : {})}
              />
            ) : null
          }
        />
      )}
      <PdfMarkupFieldsSection
        document={document}
        markups={markups}
        selectedCountPoints={selectedCountPoints}
        selectedEdges={selectedEdges}
        run={run}
        blankMeasures={blankMeasures}
        {...(onEditCategories ? { onEditFields: onEditCategories } : {})}
      />
      {edges && <PdfEdgeSection fields={edges} />}
      {host && <PdfHostSection host={host} run={run} />}
      {countPoints && <PdfCountPointSection fields={countPoints} run={run} />}
      {measured && <PdfGuideSection document={document} markupIds={measuredIds} />}
      {links.length > 0 && (
        <PdfLinkSection
          document={document}
          links={links}
          readOnly={readOnly}
          run={run}
          {...(onEditLink ? { onEditLink } : {})}
        />
      )}
      {zones && (
        <PdfZoneSection
          document={document}
          fields={zones}
          run={run}
          {...(onEditCategories ? { onEditCategories } : {})}
        >
          {/* A zone's label takes the same look (schema 56). */}
          <PdfMarkupLabelRow
            document={document}
            markups={markups}
            run={run}
            {...(labelFonts ? { look: labelFontLook(labelFonts, markups[0], document) } : {})}
            onCommitLook={(patch) => run(setMarkupsLabelFontMutation(ids, patch))}
          />
        </PdfZoneSection>
      )}
      {hasAppearance && !notesOnly && (
        <InspectorSection title="Appearance">{appearanceRows}</InspectorSection>
      )}
      {!notesOnly && textSection}
      <PdfImageSection
        document={document}
        images={markups.filter((markup): markup is PdfImageMarkup => markup.kind === 'image')}
        markupIds={ids}
        run={run}
        context={context}
        {...(image ? { port: image } : {})}
      />
      <PdfSnapshotSection
        markups={markups}
        override={own(['pictureColors'], 'Colors')}
        {...(onSnapshotColors ? { onColors: onSnapshotColors } : {})}
      />
      {!board && <PdfGroupSection document={document} markupIds={ids} run={run} />}
      <InspectorSection title="Review">
        <PdfArrangeRow document={document} markupIds={ids} run={run} />
        <PdfOutputRow
          label="Author"
          value={showText(fields.author.value, fields.author.mixed)}
          description="Who made the markup. New markups take the PDF author of Settings."
        />
        {!board && (
          <>
            <PdfSelectField
              label="Status"
              state={fields.statusId}
              options={statusOptions}
              disabled={readOnly}
              onCommit={(statusId) => write({ statusId })}
            />
            <PdfSelectField
              label="Layer"
              description="A hidden markup layer's markups are not drawn, picked or exported by default."
              state={fields.layerId}
              options={layerOptions}
              disabled={readOnly}
              onCommit={(layerId) => write({ layerId })}
            />
          </>
        )}
        <PdfOutputRow
          label="Created"
          value={fields.createdAt.mixed ? 'Mixed' : formatMarkupTime(fields.createdAt.value ?? '')}
        />
        <PdfOutputRow
          label="Modified"
          value={
            fields.modifiedAt.mixed ? 'Mixed' : formatMarkupTime(fields.modifiedAt.value ?? '')
          }
        />
      </InspectorSection>
      {single && (
        <PdfMarkupCommentsSection
          key={single.id}
          markup={single}
          run={run}
          author={savedAuthor ?? authorStore.current()}
          authorStore={authorStore}
          {...(onViewAllComments ? { onViewAll: onViewAllComments } : {})}
        />
      )}
    </>
  )
}

/** Whether a selected markup is locked (the dock panel shows `PdfMarkupLockBar` then). */
export function pdfSelectionLocked(document: PdfDocument, markupIds: readonly string[]): boolean {
  return selectedMarkups(document, markupIds).some((markup) => markup.locked)
}

/** The red locked band over the Inspector's body (UI style guide, "Inspector"). */
export function PdfMarkupLockBar({
  document,
  markupIds,
  run,
}: Pick<PdfMarkupInspectorProps, 'document' | 'markupIds' | 'run'>) {
  const ids = selectedMarkups(document, markupIds).map((markup) => markup.id)
  return (
    <div className="inspector-lock-bar absolute inset-x-0 top-0 z-10 flex h-9 items-center gap-1.5 pr-2 pl-3 text-xs">
      <Lock aria-hidden="true" className="size-3.5 shrink-0" />
      <p role="status" className="min-w-0 flex-1">
        {ids.length > 1 ? 'A selected markup is locked.' : 'This markup is locked.'}
      </p>
      <IconButton
        wrap
        size="xs"
        label="Unlock"
        disabled={!ids.length}
        onClick={() => run(updateMarkupsMutation(ids, { locked: false }))}
      >
        <LockOpen />
        Unlock
      </IconButton>
    </div>
  )
}
