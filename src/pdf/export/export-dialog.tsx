import { Check, File, FileDown, Files, Layers, Stamp } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { activityErrorMessage, startCoalesced } from '../../activity/coalesce'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { Dialog, DialogContent, DialogFooter } from '../../ui/components/dialog'
import { DialogNav } from '../../ui/components/dialog-nav'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { Kbd, KbdSubmit } from '../../ui/components/kbd'
import { RadioGroup, RadioGroupItemCard } from '../../ui/components/radio-group'
import { ProgressBar } from '../../ui/components/progress-bar'
import { ScrollArea } from '../../ui/components/scroll-area'
import { Section } from '../../ui/components/section'
import { Spinner } from '../../ui/components/spinner'
import { useCheckRange } from '../../ui/row-selection'
import { PDF_IMAGE } from '../../config/pdf-policy'
import { PdfPagePicker } from '../app/page-picker'
import { type PdfPageTarget, resolvePageTarget } from '../commands/page-target'
import type { PdfDocument } from '../model/document'
import {
  defaultExportFilters,
  markupExportFileName,
  type PdfExportMode,
  type PdfExportOutcome,
} from './options'
import { trackExportFailed } from '../../analytics'

/** What the dialog asks the app to export (the app adds the bytes and fonts: `runPdfExport`). */
export interface PdfExportRequest {
  mode: PdfExportMode
  pageIds: string[]
  statusIds: string[]
  layerIds: string[]
  /** Include zones; off by default. */
  includeZones: boolean
  /**
   * Include Auxx data: with annotations only, on by default; the file reopens in Auxx PDF with its
   * takeoff, zones and settings.
   */
  includeAuxxData: boolean
  /**
   * Flatten open note popups: flattened only, on by default; absent: on.
   */
  flattenNotePopups?: boolean
  /**
   * Reduce images above this resolution, ppi; absent: off, the default. Images are written smaller
   * for the exported file only.
   */
  reduceImagesAbovePpi?: number
  /**
   * Include searchable OCR text: on by default when the document has OCR text; absent: on.
   */
  includeOcrText?: boolean
  fileName: string
  /** One PDF or one per sheet (offered with `split`); absent: one PDF. */
  split?: 'one' | 'perSheet'
}

export interface PdfExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument | null
  /** The page in the middle of the active pane. */
  currentPageId: string | null
  /** The Pages panel's selection, for the page picker's Selected pages. */
  selectedPageIds: readonly string[]
  /**
   * Offer one PDF per sheet beside one PDF (a project's Sheets tab, `capabilities.sheets`: the one
   * Export dialog replaces Export sheets as PDF).
   */
  split?: boolean
  /**
   * Offer the "Include searchable OCR text" toggle when the document has OCR text.
   */
  hasOcrText?: boolean
  /**
   * Runs the export and saves the file on `done`; resolves with the outcome (`runPdfExport`). The
   * dialog aborts `signal` on Cancel export or when it closes.
   */
  onExport: (
    request: PdfExportRequest,
    run: { signal: AbortSignal; onProgress: (done: number, total: number) => void },
  ) => Promise<PdfExportOutcome>
}

/**
 * File › Export PDF (PDF-2 brief, decision 12): pages (the shared page picker: this page, selected
 * pages, all pages or typed pages), markups (with annotations, flattened, none) and the statuses
 * and layers to include, then Export with a progress bar and a Cancel that aborts. Follows the
 * editor dialog anatomy (`ui/export-pdf-dialog.tsx`) without its design parts.
 */
export function PdfExportDialog(props: PdfExportDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent position="tc" innerClassName="p-0">
        <DialogNav
          title="Export PDF"
          description="Write the PDF with its markups as annotations, or flattened into the pages."
          crumbs={[{ label: 'Export PDF' }]}
        />
        {props.open && props.document && <ExportContents {...props} document={props.document} />}
      </DialogContent>
    </Dialog>
  )
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'result'; outcome: PdfExportOutcome }

const MODES: { value: PdfExportMode; label: string; description: string; icon: ReactNode }[] = [
  {
    value: 'annotations',
    label: 'With annotations',
    description:
      'Markups stay editable in Bluebeam, Acrobat and other viewers. Viewers may cut off what lies past a page’s edge.',
    icon: <Stamp />,
  },
  {
    value: 'flattened',
    label: 'Flattened',
    description:
      'Markups are drawn into the pages and can no longer be edited. What lies past a page’s edge is cut off.',
    icon: <Layers />,
  },
  {
    value: 'none',
    label: 'None',
    description: 'The pages without the markups.',
    icon: <FileDown />,
  },
]

function ExportContents(props: PdfExportDialogProps & { document: PdfDocument }) {
  const { document, currentPageId, selectedPageIds } = props
  const defaults = defaultExportFilters(document)
  const [target, setTarget] = useState<PdfPageTarget>({ kind: 'all' })
  const [mode, setMode] = useState<PdfExportMode>('annotations')
  const [statusIds, setStatusIds] = useState<string[]>(defaults.statusIds)
  const [layerIds, setLayerIds] = useState<string[]>(defaults.layerIds)
  const [includeZones, setIncludeZones] = useState(false)
  const [split, setSplit] = useState<'one' | 'perSheet'>('one')
  const [includeAuxxData, setIncludeAuxxData] = useState(true)
  const [flattenNotePopups, setFlattenNotePopups] = useState(true)
  const [reduceImages, setReduceImages] = useState(false)
  const [reducePpi, setReducePpi] = useState<number>(PDF_IMAGE.reducePpi)
  const [includeOcrText, setIncludeOcrText] = useState(true)
  const hasImages = document.records.markups.some((markup) => markup.kind === 'image')
  const hasZones = document.records.markups.some((markup) => markup.kind === 'zone')
  const hasOcrText = props.hasOcrText === true
  // Notes and text markups' notes: Flatten open note popups.
  const hasNotes = document.records.markups.some(
    (markup) => markup.kind === 'note' || (markup.kind === 'text-markup' && !!markup.geometry.note),
  )
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const controller = useRef<AbortController | null>(null)
  // Closing the dialog cancels a running export.
  useEffect(() => () => controller.current?.abort(), [])

  const running = phase.kind === 'running'
  const pages = resolvePageTarget(document, target, {
    currentPageId: currentPageId ?? '',
    selectedPageIds,
  })
  // None picked yet disables Export without a message; picked pages gone say so.
  const rangeError =
    !pages.ok &&
    ((target.kind === 'range' && target.text.trim()) ||
      (target.kind === 'picked' && target.pageIds.length))
      ? pages.error
      : null
  const canExport = !running && pages.ok && pages.pageIds.length > 0
  const markupsOn = mode !== 'none'
  const fileName = markupExportFileName(document, mode)
  const reset = () => {
    if (phase.kind === 'result') setPhase({ kind: 'idle' })
  }

  const start = async () => {
    if (!pages.ok) return
    const abort = new AbortController()
    controller.current = abort
    setPhase({ kind: 'running', done: 0, total: pages.pageIds.length })
    const startedAt = performance.now()
    // The activity indicator's `export` task (LMA9, LMA12): its Cancel aborts as Cancel export does.
    const task = startCoalesced({
      kind: 'export',
      scope: { kind: 'document', documentId: document.documentId },
      detail: fileName,
      done: 0,
      total: pages.pageIds.length,
      cancel: () => abort.abort(),
    })
    const outcome = await props
      .onExport(
        {
          mode,
          pageIds: pages.pageIds,
          statusIds,
          layerIds,
          includeZones,
          includeAuxxData: mode === 'annotations' && includeAuxxData,
          ...(mode === 'flattened' && hasNotes ? { flattenNotePopups } : {}),
          ...(hasOcrText ? { includeOcrText } : {}),
          fileName,
          ...(props.split ? { split } : {}),
          ...(reduceImages && hasImages && markupsOn ? { reduceImagesAbovePpi: reducePpi } : {}),
        },
        {
          signal: abort.signal,
          onProgress: (done, total) => {
            setPhase({ kind: 'running', done, total })
            task.update({ done, total })
          },
        },
      )
      .catch((error: unknown) => {
        task.fail(activityErrorMessage(error))
        trackExportFailed('pdf', startedAt)
        throw error
      })
    if (outcome.status === 'done') task.done()
    else if (outcome.status === 'cancelled') task.canceled()
    else {
      task.fail(outcome.message)
      trackExportFailed('pdf', startedAt)
    }
    if (controller.current === abort) controller.current = null
    setPhase({ kind: 'result', outcome })
  }
  const cancel = () => {
    if (running) controller.current?.abort()
    else props.onOpenChange(false)
  }
  const outcome = phase.kind === 'result' ? phase.outcome : null
  const dismiss = running ? 'Cancel export' : outcome?.status === 'done' ? 'Close' : 'Cancel'
  const currentLabel = document.pages.find((page) => page.id === currentPageId)?.label

  return (
    <>
      <ScrollArea
        className="min-h-0 shrink"
        viewportClassName="max-h-[min(60dvh,calc(100dvh-var(--keyboard-inset,0px)-220px))]"
        noFade
      >
        <div className="flex flex-col">
          <Section title="Pages" collapsible={false}>
            <FieldPanel orientation="horizontal" defaultLabelWidth={120}>
              <FieldPanelRow title="Export" error={rangeError} isLastRow>
                <PdfPagePicker
                  value={target}
                  onChange={(next) => {
                    setTarget(next)
                    reset()
                  }}
                  selectedCount={selectedPageIds.length}
                  selectedPageIds={selectedPageIds}
                  {...(currentLabel ? { currentLabel } : {})}
                  hideThisPage={!currentPageId}
                  label="Pages"
                  rangeLabel="Pages to export"
                  disabled={running}
                />
              </FieldPanelRow>
            </FieldPanel>
          </Section>
          {props.split && (
            <Section title="Files" collapsible={false}>
              <RadioGroup
                aria-label="Files"
                value={split}
                onValueChange={(value) => {
                  setSplit(value as 'one' | 'perSheet')
                  reset()
                }}
                disabled={running}
                className="gap-2"
              >
                <RadioGroupItemCard
                  id="pdf-export-split-one"
                  value="one"
                  label="One PDF"
                  description="The sheets in one file."
                  icon={<File />}
                  size="sm"
                />
                <RadioGroupItemCard
                  id="pdf-export-split-per-sheet"
                  value="perSheet"
                  label="One PDF per sheet"
                  description="A file for each sheet, in a folder or a .zip."
                  icon={<Files />}
                  size="sm"
                />
              </RadioGroup>
            </Section>
          )}
          <Section title="Markups" collapsible={false}>
            <RadioGroup
              aria-label="Markups"
              value={mode}
              onValueChange={(value) => {
                setMode(value as PdfExportMode)
                reset()
              }}
              disabled={running}
              className="gap-2"
            >
              {MODES.map((item) => (
                <RadioGroupItemCard
                  key={item.value}
                  id={`pdf-export-mode-${item.value}`}
                  value={item.value}
                  label={item.label}
                  description={item.description}
                  icon={item.icon}
                  size="sm"
                />
              ))}
            </RadioGroup>
            {mode === 'annotations' && (
              <div className="mt-2">
                <OptionRow
                  title="Include Auxx data"
                  hint="Reopens in Auxx PDF with takeoff, zones and settings. Turn off to share a clean copy."
                  disabled={running}
                  checked={includeAuxxData}
                  onChange={(on) => {
                    setIncludeAuxxData(on)
                    reset()
                  }}
                />
              </div>
            )}
            {mode === 'flattened' && hasNotes && (
              <div className="mt-2">
                <OptionRow
                  title="Flatten open note popups"
                  hint="Open popups are drawn with their text. Closed ones show only the note icon."
                  disabled={running}
                  checked={flattenNotePopups}
                  onChange={(on) => {
                    setFlattenNotePopups(on)
                    reset()
                  }}
                />
              </div>
            )}
          </Section>
          <CheckList
            title="Statuses"
            items={document.markupStatuses}
            checked={statusIds}
            disabled={running || !markupsOn}
            onChange={(ids) => {
              setStatusIds(ids)
              reset()
            }}
          />
          <CheckList
            title="Layers"
            items={document.layers}
            checked={layerIds}
            disabled={running || !markupsOn}
            onChange={(ids) => {
              setLayerIds(ids)
              reset()
            }}
            last={!hasZones && !hasImages && !hasOcrText}
          />
          {hasImages && (
            <Section
              title="Images"
              collapsible={false}
              className={hasZones || hasOcrText ? undefined : '[&>[data-slot=section]]:border-b-0'}
            >
              <OptionRow
                title="Reduce images above"
                selectionLabel="Reduce images"
                hint="Images drawn smaller than their pixels allow are written smaller. The document keeps the stored files."
                disabled={running || !markupsOn}
                checked={reduceImages}
                onChange={(on) => {
                  setReduceImages(on)
                  reset()
                }}
                trailing={
                  <FieldInputAdapter
                    kind="number"
                    aria-label="Image resolution limit"
                    className="w-24 shrink-0"
                    min={PDF_IMAGE.reducePpiRange[0]}
                    max={PDF_IMAGE.reducePpiRange[1]}
                    integer
                    unit="ppi"
                    disabled={running || !markupsOn || !reduceImages}
                    value={reducePpi}
                    onValueChange={(next) => {
                      if (next === undefined) return
                      setReducePpi(next)
                      reset()
                    }}
                  />
                }
              />
            </Section>
          )}
          {hasZones && (
            <Section
              title="Zones"
              collapsible={false}
              className={hasOcrText ? undefined : '[&>[data-slot=section]]:border-b-0'}
            >
              <OptionRow
                title="Include zones"
                hint="Each zone as a polygon on a Zones layer."
                disabled={running || !markupsOn}
                checked={includeZones}
                onChange={(on) => {
                  setIncludeZones(on)
                  reset()
                }}
              />
            </Section>
          )}
          {hasOcrText && (
            <Section
              title="Text"
              collapsible={false}
              className="[&>[data-slot=section]]:border-b-0"
            >
              <OptionRow
                title="Include searchable OCR text"
                hint="Embeds recognized text invisibly so the exported PDF is searchable and selectable."
                disabled={running}
                checked={includeOcrText}
                onChange={(on) => {
                  setIncludeOcrText(on)
                  reset()
                }}
              />
            </Section>
          )}
        </div>
      </ScrollArea>
      <DialogFooter className="shrink-0 border-t px-4 py-1 sm:flex-col sm:items-stretch">
        {phase.kind === 'running' && (
          <ProgressBar label="Export progress" value={phase.done / Math.max(1, phase.total)} />
        )}
        {outcome?.status === 'done' && (
          <p role="status" className="muted flex items-center gap-1">
            <Check className="size-4 text-info" />
            Exported {outcome.pages} {outcome.pages === 1 ? 'page' : 'pages'} to {outcome.fileName}.
          </p>
        )}
        {outcome?.status === 'done' && !!outcome.notes?.length && (
          <p role="status" className="muted" data-pdf-export-notes>
            {outcome.notes.join(' ')}
          </p>
        )}
        {outcome?.status === 'cancelled' && (
          <p role="status" className="muted">
            Export canceled. No file was written.
          </p>
        )}
        {outcome?.status === 'failed' && (
          <p role="alert" className="error">
            {outcome.message}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" aria-label={dismiss} onClick={cancel}>
            {dismiss} <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          <Button
            data-dialog-submit
            variant="outline"
            size="sm"
            aria-label={running ? 'Exporting…' : 'Export'}
            onClick={() => void start()}
            disabled={!canExport}
          >
            {running ? (
              <>
                <Spinner decorative /> Exporting…
              </>
            ) : (
              <>
                Export <KbdSubmit variant="outline" size="sm" />
              </>
            )}
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

/** A checklist section (statuses or layers) with a select-all box in its header. */
function CheckList({
  title,
  items,
  checked,
  disabled,
  onChange,
  last,
}: {
  title: string
  items: readonly { id: string; name: string }[]
  checked: readonly string[]
  disabled: boolean
  onChange: (ids: string[]) => void
  last?: boolean
}) {
  const count = items.filter((item) => checked.includes(item.id)).length
  const checkRange = useCheckRange(items.map((item) => item.id))
  return (
    <Section
      title={title}
      icon={
        <Checkbox
          className="ml-2 block"
          aria-label={`Include every ${title.toLowerCase().replace(/es$|s$/, '')}`}
          disabled={disabled}
          checked={count === items.length ? true : count ? 'indeterminate' : false}
          onCheckedChange={(all) => onChange(all === true ? items.map((item) => item.id) : [])}
        />
      }
      secondary={`${count} of ${items.length}`}
      collapsible={false}
      className={last ? '[&>[data-slot=section]]:border-b-0' : undefined}
    >
      <div role="group" aria-label={title}>
        <TreeRowList
          items={[...items]}
          getKey={(item) => item.id}
          renderRow={(item) => (
            <TreeRow
              compact
              selectable
              selecting
              toggleSelectionOnRowClick
              connector={false}
              title={item.name}
              selectionLabel={item.name}
              disabled={disabled}
              selected={checked.includes(item.id)}
              onSelectChange={(on, modifiers) => {
                const ids = checkRange.rows(item.id, on, modifiers)
                onChange(
                  on
                    ? [...new Set([...checked, ...ids])]
                    : checked.filter((id) => !ids.includes(id)),
                )
              }}
            />
          )}
        />
      </div>
    </Section>
  )
}

/** One on/off option as a checked row, with its explanation under the title. */
function OptionRow({
  title,
  selectionLabel = title,
  hint,
  checked,
  disabled,
  onChange,
  trailing,
}: {
  title: string
  selectionLabel?: string
  hint?: string
  checked: boolean
  disabled: boolean
  onChange: (on: boolean) => void
  trailing?: ReactNode
}) {
  return (
    <div className="flex flex-col">
      <TreeRow
        compact
        selectable
        selecting
        toggleSelectionOnRowClick
        connector={false}
        title={title}
        selectionLabel={selectionLabel}
        disabled={disabled}
        selected={checked}
        onSelectChange={(on) => onChange(on)}
        trailing={trailing}
      />
      {hint && <p className="muted pr-1 pl-9 text-xs">{hint}</p>}
    </div>
  )
}
