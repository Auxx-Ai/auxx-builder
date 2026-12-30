import { usePhone } from '../../ui/lib/device-layout'
import { memo, type ReactNode, useMemo } from 'react'
import type { PdfEdgeRef } from '../model/edge-tags'
import { DockPanel, INSPECTOR_SCROLLBAR } from '../../ui/components/dock-panel'
import { InspectorBreadcrumb } from '../../ui/inspector-breadcrumb'
import { PdfCommentsButton } from '../comments/comments-button'
import { PdfCommentsView } from '../comments/comments-view'
import type { PdfMarkup } from '../model/markup'
import { SectionsReadOnly } from '../../ui/components/section'
import { SectionStateScope } from '../../ui/components/section-state-scope'
import { FieldPanelRow } from '../../ui/field-panel'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES, type DrawingPhase } from '../../guides/phase'
import type { PdfSetPhase, PdfSplitFrom } from './set-wiring'
import { InspectorSection } from '../../ui/inspector-section'
import { useCommittedText } from '../../ui/use-committed-text'
import {
  PdfMarkupInspector,
  PdfMarkupLockBar,
  PdfMarkupHeaderActions,
  PdfMarkupHeaderName,
  pdfMarkupHeaderEditable,
  pdfMarkupHeaderTitle,
  PdfPageScaleRows,
  pdfSelectionLocked,
  type PdfRunCommand,
} from '../inspector'
import type { PdfFormField } from '../forms/field-cache'
import { PdfFormFieldSection } from '../inspector/form-field-section'
import {
  PdfFormWidgetHeaderName,
  PdfFormWidgetInspector,
  type PdfFormWidgetInspectorPort,
  PdfFormWidgetLockButton,
  pdfFormWidgetTitle,
} from '../inspector/form-widget-inspector'
import { selectedMarkups } from '../inspector/markup-fields'
import { pdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import { pageIssueText, pageVersionList, pageWithIssueText } from '../model/page-versions'
import { type SheetHistoryEntry, SheetHistoryRows } from './sheet-history'
import { SheetSourceRow, type SheetSourceTarget } from '../../ui/project-folders/sheet-source-row'
import { usePdfLiveZoom } from '../workspace/camera-store'
import type { PdfPresentation } from '../workspace/contracts'
import { Button } from '../../ui/components/button'
import {
  formatByteLength,
  formatPageSize,
  formatZoom,
  pageIndexOf,
  pageOrientation,
  type PdfDisplayUnits,
} from './format'
import type { PdfFileAvailability } from '../session/pdf-session'
import type { SheetStoreFact } from '../store/types'
import type { PdfImageSectionPort } from '../inspector/image-section'
import { PDF_PANEL_WIDTHS } from './preferences'
import type { BoardInspectorView } from '../board/inspector/board-inspector'

const AVAILABILITY: Record<PdfFileAvailability, string> = {
  persistent: 'Kept on this device',
  session: 'This session only',
  missing: 'File missing',
}

export interface PdfInspectorProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  width: number
  onWidthChange: (width: number) => void
  narrow: boolean
  document: PdfDocument | null
  availability: PdfFileAvailability | null
  /**
   * The Document section's rows from the store (`SheetStore.about`: a project's sheets), in place of
   * the file's name, size and storage; absent or null: the file's.
   */
  facts?: readonly SheetStoreFact[] | null
  presentation: PdfPresentation | null
  units: PdfDisplayUnits
  /**
   * Renames the document (a project's Sheets tab: the project); returns the refusal text, or null.
   * Null: the tab is not renamed here (`SheetStore.tab.rename`), and its name shows read-only.
   */
  onRename: ((name: string) => string | null) | null
  /** The active tab's selected markups (P2-g's selection store); empty: the document's sections. */
  markupIds?: readonly string[]
  /** One atomic command on the document (P2-k's sections). */
  run?: PdfRunCommand
  /** Calibrate (Choose a scale) for a page: the page section and a measurement's Not calibrated. */
  onCalibrate?: (pageId: string) => void
  /** Opens the Measurement types dialog at a type. */
  onEditType?: (typeId: string) => void
  /** The text box or callout whose text is being edited in place: its Text section edits the selection. */
  editingTextMarkupId?: string | null
  /** Opens the link dialog for a selected link (P5-d). */
  onEditLink?: (markupId: string) => void
  /** A command without an undo step: a note's Open switch; absent: `run`. */
  runWithoutUndo?: PdfRunCommand
  /** Add leader on the one selected text box or callout. */
  onAddLeader?: () => void
  /** Opens the Fields dialog on a field (Edit fields…). */
  onEditCategories?: (fieldId: string) => void
  /** The image commands and file sizes of the Image section. */
  image?: PdfImageSectionPort
  /** Opens Colors… on the selected snapshots. */
  onSnapshotColors?: () => void
  /** Opens an earlier version of the current page read-only (slip sheets). */
  onOpenVersion?: (pageId: string) => void
  /** Compare with previous version: the Compare dialog on the page and its earlier version. */
  onComparePreviousVersion?: (pageId: string) => void
  /**
   * The current page's sheet history on a project tab (`tabSheetHistory`): shown in place of
   * Versions; earlier revisions open with `onOpenVersion`. Absent or empty: the page's Versions.
   */
  sheetHistory?: readonly SheetHistoryEntry[]
  /**
   * The current page's sheet revision on a project tab, when it was taken in from a bound folder
   * (`tabSheetSource`): the Page section's Source file row.
   */
  sheetSource?: SheetSourceTarget | null
  /** The selected count's selected points (sized counts: Mark and Rotation). */
  selectedCountPoints?: readonly number[] | null
  /** The selected area's selected holes, by loop (HF15). */
  selectedHoles?: readonly number[] | null
  /** The selected edges of the one selected area, perimeter or Linear. */
  selectedEdges?: readonly PdfEdgeRef[] | null
  /**
   * The document is view only (a cloud viewer's copy): the markup sections show their values with
   * every control disabled. The document's history refuses edits anyway.
   */
  readOnly?: boolean
  /**
   * The form field focused on the page (`FORM-e`): its section comes first while no markup is
   * selected.
   */
  formField?: { field: PdfFormField; readOnly: boolean; readOnlyReason?: string } | null
  /**
   * Field boxes selected in Edit form (`FA-e`): their sections take the panel while the session has
   * a selection.
   */
  formWidgets?: PdfFormWidgetInspectorPort | null
  /**
   * The checklist item selected in the Checklist section: its title and sections take the panel
   * while no markup is selected.
   */
  checklistItem?: { title: string; content: ReactNode } | null
  /**
   * The active set's phase for this PDF when the set lists it (TG3): the Phase row shows it read
   * only; null or absent: the PDF's own phase, edited here.
   */
  setPhase?: PdfSetPhase | null
  /**
   * The PDF is a file split from a volume: the Split from row, with Open source (read only) when
   * `onOpenSource` is given.
   */
  splitFrom?: PdfSplitFrom | null
  onOpenSource?: (sourceId: string) => void
  /**
   * The active tab is a detail board: the board's header and sections (`useBoardInspector`) take
   * the panel instead of the PDF's.
   */
  board?: BoardInspectorView | null
  /**
   * The Comments view (PDF comments plan, C7 to C9): open, it takes the panel under a Properties ›
   * Comments breadcrumb, also while markups are selected; the header's button opens it. Absent: no
   * Comments view.
   */
  comments?: PdfInspectorComments | null
  /**
   * Edit sketch runs on the one markup of `markupIds`, which is the session's target and not the
   * selection, and `document` is the draft: its rows read only, under the session's note.
   */
  sketchSession?: PdfInspectorSketchSession | null
}

export interface PdfInspectorSketchSession {
  /** The sketch is invalid now: what the drawing decides reads blank (SI5). */
  invalid: boolean
  /** The rows of the sketch's selected edges, above the object's. */
  edges?: ReactNode
}

export interface PdfInspectorComments {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A row click: the markup shown and selected (`PdfCommentsViewProps.onGoTo`). */
  onGoTo: (markupId: string) => void
  isHidden: (markup: PdfMarkup) => boolean
}

/** The note above the read-only rows during Edit sketch (as the builder's `SKETCH_SESSION_NOTE`). */
export const PDF_SKETCH_SESSION_NOTE = 'Finish or Cancel the sketch to edit properties.'

/** Nothing writes through the rows of a session (SI3); their controls are disabled too. */
const refuseInSketchSession: PdfRunCommand = () => PDF_SKETCH_SESSION_NOTE

/**
 * The object's sections during Edit sketch: read only, yet they collapse. A memo with props that
 * change only with a new draft: the app renders on every pointer move of a session, the rows are
 * worked out in render, and a read-only row needs none of the app's callbacks.
 */
const PdfSketchSessionMarkup = memo(function PdfSketchSessionMarkup({
  document,
  markupId,
  units,
  invalid,
}: {
  document: PdfDocument
  markupId: string
  units: PdfDisplayUnits
  invalid: boolean
}) {
  const markupIds = useMemo(() => [markupId], [markupId])
  return (
    <SectionsReadOnly>
      <PdfMarkupInspector
        document={document}
        markupIds={markupIds}
        run={refuseInSketchSession}
        units={units}
        blankMeasures={invalid}
      />
    </SectionsReadOnly>
  )
})

/** The select's value for an unset phase (a select has no empty value). */
const NO_PHASE = 'none'

/**
 * The PDF app's Inspector (plan, "Layout"): with nothing selected, the document's and the current
 * page's properties and the tab's view; with markups selected, their sections (P2-k) and the locked
 * band while one of them is locked.
 */
export function PdfInspector(props: PdfInspectorProps) {
  // Its sections remember their open state (`pdf.inspector`, panel state plan `PS-6`).
  return (
    <SectionStateScope name="pdf.inspector">
      <PdfInspectorPanel {...props} />
    </SectionStateScope>
  )
}

function PdfInspectorPanel({
  open,
  onOpenChange,
  width,
  onWidthChange,
  narrow,
  document,
  availability,
  facts = null,
  presentation,
  units,
  onRename,
  markupIds = [],
  run,
  runWithoutUndo,
  onCalibrate,
  onEditType,
  editingTextMarkupId = null,
  onEditLink,
  onAddLeader,
  onEditCategories,
  image,
  onSnapshotColors,
  onOpenVersion,
  onComparePreviousVersion,
  sheetHistory,
  sheetSource = null,
  selectedCountPoints = null,
  selectedHoles = null,
  selectedEdges = null,
  readOnly = false,
  formField = null,
  formWidgets = null,
  checklistItem = null,
  setPhase = null,
  splitFrom = null,
  onOpenSource,
  board = null,
  comments = null,
  sketchSession = null,
}: PdfInspectorProps) {
  const phone = usePhone()
  if (board)
    return (
      <DockPanel
        open={open}
        onOpenChange={onOpenChange}
        side="right"
        isDocked={!narrow}
        phoneSheet={phone}
        width={width}
        onWidthChange={onWidthChange}
        minWidth={PDF_PANEL_WIDTHS.right.min}
        maxWidth={PDF_PANEL_WIDTHS.right.max}
        title={board.title}
        headerContent={board.headerContent}
        closeLabel="Close properties panel"
        className="properties-panel"
        compactHeaderActions
        viewportClassName="p-0"
        scrollbarClassName={INSPECTOR_SCROLLBAR}
      >
        {board.content}
      </DockPanel>
    )
  if (comments?.open && document && run)
    return (
      <DockPanel
        open={open}
        onOpenChange={onOpenChange}
        side="right"
        isDocked={!narrow}
        phoneSheet={phone}
        width={width}
        onWidthChange={onWidthChange}
        minWidth={PDF_PANEL_WIDTHS.right.min}
        maxWidth={PDF_PANEL_WIDTHS.right.max}
        title="Comments"
        closeLabel="Close properties panel"
        className="properties-panel"
        compactHeaderActions
        viewportClassName="p-0"
        scrollbarClassName={INSPECTOR_SCROLLBAR}
      >
        <PdfCommentsView
          document={document}
          run={run}
          selectedIds={markupIds}
          isHidden={comments.isHidden}
          onGoTo={comments.onGoTo}
          header={
            <InspectorBreadcrumb
              parent="Properties"
              parentLabel="Back to properties"
              onParent={() => comments.onOpenChange(false)}
              current="Comments"
            />
          }
        />
      </DockPanel>
    )
  const commentsButton =
    comments && document ? (
      <PdfCommentsButton document={document} onOpen={() => comments.onOpenChange(true)} />
    ) : null
  if (formWidgets?.widgetIds.length && formWidgets.form.widgetById(formWidgets.widgetIds[0]))
    return (
      <DockPanel
        open={open}
        onOpenChange={onOpenChange}
        side="right"
        isDocked={!narrow}
        phoneSheet={phone}
        width={width}
        onWidthChange={onWidthChange}
        minWidth={PDF_PANEL_WIDTHS.right.min}
        maxWidth={PDF_PANEL_WIDTHS.right.max}
        title={pdfFormWidgetTitle(formWidgets.form, formWidgets.widgetIds)}
        headerContent={<PdfFormWidgetHeaderName port={formWidgets} />}
        actions={<PdfFormWidgetLockButton port={formWidgets} />}
        closeLabel="Close properties panel"
        className="properties-panel"
        compactHeaderActions
        viewportClassName="p-0"
        scrollbarClassName={INSPECTOR_SCROLLBAR}
      >
        <fieldset
          disabled={readOnly}
          data-view-only={readOnly ? '' : undefined}
          className="contents"
        >
          <PdfFormWidgetInspector port={formWidgets} />
        </fieldset>
      </DockPanel>
    )
  const markups = document && run ? selectedMarkups(document, markupIds) : []
  if (document && run && markups.length > 0)
    return (
      <DockPanel
        open={open}
        onOpenChange={onOpenChange}
        side="right"
        isDocked={!narrow}
        phoneSheet={phone}
        width={width}
        onWidthChange={onWidthChange}
        minWidth={PDF_PANEL_WIDTHS.right.min}
        maxWidth={PDF_PANEL_WIDTHS.right.max}
        title={pdfMarkupHeaderTitle(document, markupIds)}
        headerContent={
          !readOnly && pdfMarkupHeaderEditable(document, markupIds) ? (
            <PdfMarkupHeaderName document={document} markupIds={markupIds} run={run} />
          ) : undefined
        }
        actions={
          readOnly ? (
            commentsButton
          ) : (
            <>
              {commentsButton}
              <PdfMarkupHeaderActions
                document={document}
                markupIds={markupIds}
                run={run}
                {...(presentation
                  ? {
                      onEditGroup: (groupId: string) =>
                        pdfSelectionStore(presentation.id).editGroup(groupId),
                    }
                  : {})}
              />
            </>
          )
        }
        closeLabel="Close properties panel"
        className="properties-panel"
        compactHeaderActions
        viewportClassName="p-0"
        scrollbarClassName={INSPECTOR_SCROLLBAR}
        overlay={
          !readOnly && pdfSelectionLocked(document, markupIds) ? (
            <PdfMarkupLockBar document={document} markupIds={markupIds} run={run} />
          ) : undefined
        }
      >
        {sketchSession && markups.length === 1 ? (
          <div
            role="group"
            aria-label="Sketch session properties"
            className="contents"
            data-tool-keeps-enter=""
          >
            <p className="muted px-3 pt-2 text-xs">{PDF_SKETCH_SESSION_NOTE}</p>
            {sketchSession.edges}
            <PdfSketchSessionMarkup
              document={document}
              markupId={markups[0].id}
              units={units}
              invalid={sketchSession.invalid}
            />
          </div>
        ) : (
          /* View only: a disabled fieldset turns off every control of the sections at once. */
          <fieldset
            disabled={readOnly}
            data-view-only={readOnly ? '' : undefined}
            className="contents"
          >
            <PdfMarkupInspector
              document={document}
              markupIds={markupIds}
              run={run}
              {...(runWithoutUndo ? { runWithoutUndo } : {})}
              units={units}
              editingTextMarkupId={editingTextMarkupId}
              {...(onEditLink ? { onEditLink } : {})}
              {...(onAddLeader ? { onAddLeader } : {})}
              {...(onEditCategories ? { onEditCategories } : {})}
              {...(image ? { image } : {})}
              {...(onSnapshotColors ? { onSnapshotColors } : {})}
              {...(onCalibrate ? { onCalibrate } : {})}
              {...(onEditType ? { onEditType } : {})}
              {...(selectedCountPoints ? { selectedCountPoints } : {})}
              {...(selectedHoles ? { selectedHoles } : {})}
              {...(selectedEdges ? { selectedEdges } : {})}
              {...(comments ? { onViewAllComments: () => comments.onOpenChange(true) } : {})}
            />
          </fieldset>
        )}
      </DockPanel>
    )
  if (document && checklistItem)
    return (
      <DockPanel
        open={open}
        onOpenChange={onOpenChange}
        side="right"
        isDocked={!narrow}
        phoneSheet={phone}
        width={width}
        onWidthChange={onWidthChange}
        minWidth={PDF_PANEL_WIDTHS.right.min}
        maxWidth={PDF_PANEL_WIDTHS.right.max}
        title={checklistItem.title}
        closeLabel="Close properties panel"
        className="properties-panel"
        compactHeaderActions
        viewportClassName="p-0"
        scrollbarClassName={INSPECTOR_SCROLLBAR}
      >
        <fieldset
          disabled={readOnly}
          data-view-only={readOnly ? '' : undefined}
          className="contents"
        >
          {checklistItem.content}
        </fieldset>
      </DockPanel>
    )
  const index = document && presentation ? pageIndexOf(document.pages, presentation.pageId) : null
  const page = document && index !== null ? document.pages[index] : null
  return (
    <DockPanel
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      isDocked={!narrow}
      phoneSheet={phone}
      width={width}
      onWidthChange={onWidthChange}
      minWidth={PDF_PANEL_WIDTHS.right.min}
      maxWidth={PDF_PANEL_WIDTHS.right.max}
      title={document ? 'Document' : 'Properties'}
      actions={commentsButton}
      headerContent={
        document && !readOnly && onRename ? (
          <InspectorDocumentName
            key={document.documentId}
            name={document.name}
            onRename={onRename}
          />
        ) : document && !onRename ? (
          <output
            aria-label="Document name"
            className="block min-w-0 truncate px-1 text-xs font-semibold tracking-wide"
            title={document.name}
          >
            {document.name}
          </output>
        ) : undefined
      }
      closeLabel="Close properties panel"
      className="properties-panel"
      compactHeaderActions
      viewportClassName="p-0"
      scrollbarClassName={INSPECTOR_SCROLLBAR}
    >
      {document ? (
        <>
          {formField && run && (
            <PdfFormFieldSection
              // By document too: a value typed but not committed never lands in another tab's.
              key={`${document.documentId} ${formField.field.name}`}
              field={formField.field}
              values={document.records.formValues}
              run={run}
              readOnly={readOnly || formField.readOnly}
              {...(formField.readOnlyReason ? { readOnlyReason: formField.readOnlyReason } : {})}
            />
          )}
          <InspectorSection title="Document">
            {facts?.map((fact) => (
              <FieldPanelRow
                key={fact.label}
                title={fact.title}
                {...(fact.description ? { description: fact.description } : {})}
              >
                <output aria-label={fact.label}>{fact.value}</output>
              </FieldPanelRow>
            ))}
            {!facts && (
              <>
                <FieldPanelRow title="File">
                  <output
                    aria-label="File name"
                    className="max-w-full overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    title={document.source.fileName}
                  >
                    {document.source.fileName}
                  </output>
                </FieldPanelRow>
                <FieldPanelRow title="File size">
                  <output aria-label="File size">
                    {formatByteLength(document.source.byteLength)}
                  </output>
                </FieldPanelRow>
              </>
            )}
            <FieldPanelRow title="Pages">
              <output aria-label="Page count">{document.pages.length}</output>
            </FieldPanelRow>
            <PdfPhaseRow document={document} setPhase={setPhase} run={run} readOnly={readOnly} />
            {splitFrom && (
              <FieldPanelRow
                title="Split from"
                description="The volume this PDF was split from, kept hidden in the project as its source."
              >
                <span className="flex min-w-0 items-center gap-1">
                  <output
                    aria-label="Split from"
                    className="min-w-0 truncate"
                    title={splitFrom.text}
                  >
                    {splitFrom.text}
                  </output>
                  {splitFrom.found && onOpenSource && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="shrink-0"
                      data-testid="pdf-open-split-source"
                      onClick={() => onOpenSource(splitFrom.sourceId)}
                    >
                      Open source
                    </Button>
                  )}
                </span>
              </FieldPanelRow>
            )}
            {availability && !facts && (
              <FieldPanelRow
                title="Stored"
                description="Where the PDF's file is kept. A file kept for this session only must be opened again after closing."
              >
                <output aria-label="Storage">{AVAILABILITY[availability]}</output>
              </FieldPanelRow>
            )}
          </InspectorSection>
          {page && (
            <InspectorSection title="Page">
              <FieldPanelRow title="Label">
                <output aria-label="Page label">{page.label}</output>
              </FieldPanelRow>
              {page.issue && (
                // The issue the page came with.
                <FieldPanelRow
                  title="Issue"
                  description="The issue a slip sheet brought this page in with."
                >
                  <output aria-label="Page issue" data-testid="pdf-page-issue">
                    {pageIssueText(page.issue)}
                  </output>
                </FieldPanelRow>
              )}
              <FieldPanelRow title="Number">
                <output aria-label="Page number">
                  {index! + 1} of {document.pages.length}
                </output>
              </FieldPanelRow>
              <FieldPanelRow title="Size">
                <output aria-label="Page size">{formatPageSize(page, units)}</output>
              </FieldPanelRow>
              <FieldPanelRow title="Orientation">
                <output aria-label="Page orientation">{pageOrientation(page)}</output>
              </FieldPanelRow>
              <FieldPanelRow title="Rotation" description="The page's own rotation in the file.">
                <output aria-label="Page rotation">{page.rotation}°</output>
              </FieldPanelRow>
              <PdfPageScaleRows
                document={document}
                pageId={page.id}
                {...(onCalibrate ? { onCalibrate } : {})}
              />
              {sheetSource && <SheetSourceRow target={sheetSource} />}
              {sheetHistory?.length ? (
                <SheetHistoryRows
                  entries={sheetHistory}
                  onOpen={onOpenVersion}
                  {...(onComparePreviousVersion
                    ? { onCompare: () => onComparePreviousVersion(page.id) }
                    : {})}
                />
              ) : (
                <PageVersionRows
                  document={document}
                  pageId={page.id}
                  onOpen={onOpenVersion}
                  onCompare={onComparePreviousVersion}
                />
              )}
            </InspectorSection>
          )}
          {presentation && (
            <InspectorSection title="View">
              <FieldPanelRow title="Zoom">
                <LiveZoom presentation={presentation} />
              </FieldPanelRow>
              <FieldPanelRow
                title="Rotation"
                description="Rotate view turns this tab only; the pages are unchanged."
              >
                <output aria-label="View rotation">{presentation.rotation}°</output>
              </FieldPanelRow>
            </InspectorSection>
          )}
        </>
      ) : (
        <p className="panel-empty">No PDF open</p>
      )}
    </DockPanel>
  )
}

/** The page's Versions (slip sheets): its earlier versions, latest first, to open. */
function PageVersionRows({
  document,
  pageId,
  onOpen,
  onCompare,
}: {
  document: PdfDocument
  pageId: string
  onOpen?: (pageId: string) => void
  onCompare?: (pageId: string) => void
}) {
  const versions = pageVersionList(document, pageId)
  if (!versions.length) return null
  const current = document.pages.find((page) => page.id === pageId)
  return (
    <FieldPanelRow
      title="Versions"
      description="Earlier versions a slip sheet replaced; they open read-only."
    >
      <div className="flex w-full flex-col" data-testid="pdf-page-versions">
        {current?.issue && (
          // The current version's issue (VS18): "Current (S-102 · Bulletin 3 · Oct 21)".
          <span className="px-3 py-1 text-sm" data-page-version-current>
            {`Current (${pageWithIssueText(current)})`}
          </span>
        )}
        {versions.map((version) => (
          <Button
            key={version.page.id}
            variant="ghost"
            size="xs"
            className="w-full justify-start"
            disabled={!onOpen}
            onClick={() => onOpen?.(version.page.id)}
          >
            {version.name}
          </Button>
        ))}
        {onCompare && (
          <Button
            variant="ghost"
            size="xs"
            className="w-full justify-start"
            data-testid="pdf-page-compare-previous"
            onClick={() => onCompare(pageId)}
          >
            Compare with previous version
          </Button>
        )}
      </div>
    </FieldPanelRow>
  )
}

function InspectorDocumentName({
  name,
  onRename,
}: {
  name: string
  onRename: (name: string) => string | null
}) {
  const field = useCommittedText({
    value: name,
    apply: (text) => {
      const next = text.trim()
      if (!next || next === name) return null
      return onRename(next)
    },
    enter: { preventDefault: true, commit: false, blur: true },
    escape: { preventDefault: true, stopPropagation: true },
    ignoreComposing: true,
    clearErrorOnChange: true,
  })
  return (
    <input
      aria-label="Document name"
      aria-invalid={!!field.error}
      title={field.error ?? undefined}
      className="h-7 w-full min-w-0 rounded bg-transparent px-1 text-xs font-semibold tracking-wide outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring aria-invalid:ring-1 aria-invalid:ring-destructive"
      {...field.inputProps}
    />
  )
}

/** The tab's zoom as shown: while the view zooms it is ahead of the workspace's. */
function LiveZoom({ presentation }: { presentation: PdfPresentation }) {
  const zoom = usePdfLiveZoom(presentation.id, presentation.camera.zoom)
  return <output aria-label="View zoom">{formatZoom(zoom)}</output>
}

/**
 * The Document section's Phase: a PDF outside a Set chooses its own; in the active set the phase is
 * the set's (or the member's own, set in the Set panel), shown here read only with where it comes
 * from.
 */
function PdfPhaseRow({
  document,
  setPhase,
  run,
  readOnly,
}: {
  document: PdfDocument
  setPhase: PdfSetPhase | null
  run?: PdfRunCommand
  readOnly?: boolean
}) {
  if (setPhase) {
    const phase = setPhase.own ?? setPhase.phase
    const text = setPhase.own
      ? `${DRAWING_PHASE_LABELS[setPhase.own]} (its own in the project)`
      : phase
        ? `From the project: ${DRAWING_PHASE_LABELS[phase]}`
        : 'From the project: not set'
    return (
      <FieldPanelRow
        title="Phase"
        description={`This PDF is in the project “${setPhase.setName}”: its phase is set in the Project panel.`}
      >
        <output aria-label="Phase">{text}</output>
      </FieldPanelRow>
    )
  }
  return (
    <FieldPanelRow
      title="Phase"
      description="How complete the drawings are; guide entries for other phases do not apply."
    >
      <FieldInputAdapter
        kind="select"
        aria-label="Phase"
        value={document.phase ?? NO_PHASE}
        disabled={readOnly || !run}
        onValueChange={(value) =>
          run?.((candidate) => {
            if (value === NO_PHASE) delete candidate.phase
            else candidate.phase = value as DrawingPhase
          })
        }
      >
        <option value={NO_PHASE}>Not set</option>
        {DRAWING_PHASES.map((phase) => (
          <option key={phase} value={phase}>
            {DRAWING_PHASE_LABELS[phase]}
          </option>
        ))}
      </FieldInputAdapter>
    </FieldPanelRow>
  )
}
