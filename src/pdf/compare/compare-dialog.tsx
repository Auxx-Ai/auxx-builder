/**
 * The Compare dialog (brief P5-i): Pages (a page against a page) or Documents (pairs by label, then
 * order, unmatched pages listed), the newer and the older side among the open PDFs, each pair's
 * alignment with Align… (the Align pages dialog), the options (sensitivity, minimum change size,
 * colors for added and removed, the cloud's line width and scallop length, Also mark the older
 * sheet), and Compare, which runs the job with progress per page pair until it is done or
 * cancelled.
 *
 * The older page may be an earlier version of a sheet (Compare with previous version, S5): the
 * older page list adds the document's earlier versions, and the older sheet is not marked then.
 */
import { startTransition, useEffect, useRef, useState } from 'react'
import type { PdfCompareSensitivity } from '../../config/pdf-compare-policy'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { RadioTab, RadioTabItem } from '../../ui/components/radio-tab'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { PdfColorPopover } from '../inspector/fields'
import { PdfPaperLengthField } from '../inspector/paper-length-field'
import type { PdfDocument } from '../model/document'
import type { PdfAlignedPageRef } from '../model/page-alignment'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import type { PdfAlignPagesRequest } from './align-pages-model'
import { transformText } from './align-pages-model'
import {
  type CompareMode,
  type CompareOptions,
  type ComparePlanPair,
  type CompareRequest,
  compareOlderIsVersion,
  comparePlan,
} from './compare-model'
import { pageVersionsOf } from '../model/page-versions'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import { hasOwnFile } from '../store/project-view-source'

/**
 * Whether a side is a project's document (a view with no file of its own, `hasOwnFile`, or a sheet
 * file): Compare writes no markups there (`status: 'regions'`), so Also mark the older sheet has
 * nothing to mark. `SG-12`: asked of the picked document, not of the tab id.
 */
const isProjectSide = (documents: readonly PdfDocument[], documentId: string) => {
  if (isSheetFileDocumentId(documentId)) return true
  const document = documents.find((each) => each.documentId === documentId)
  return !!document && !hasOwnFile(document)
}

/** How a run reports back to the dialog. */
export interface CompareRunControl {
  signal: AbortSignal
  onProgress: (done: number, total: number) => void
}

export interface PdfCompareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The request to open on (`defaultCompareRequest`); null closes the contents. */
  initialRequest: CompareRequest | null
  /** The open PDFs to pick from; their remembered alignments show live. */
  documents: readonly PdfDocument[]
  /** Opens Align pages for a pair (the newer side keeps the alignment). */
  onAlign: (pair: PdfAlignPagesRequest) => void
  /**
   * Runs the compare and adds its clouds; resolves with a refusal, or null once done (the dialog
   * closes). Rejects with an `AbortError` once cancelled.
   */
  onCompare: (request: CompareRequest, control: CompareRunControl) => Promise<string | null>
}

export function PdfCompareDialog(props: PdfCompareDialogProps) {
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Compare"
      description="Cloud what changed between an older and a newer page or document."
      size="xl"
    >
      {props.open && props.initialRequest && (
        <CompareContents {...props} initialRequest={props.initialRequest} />
      )}
    </PdfDialog>
  )
}

const SENSITIVITIES: readonly [PdfCompareSensitivity, string][] = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
]

function CompareContents({
  initialRequest,
  documents,
  onOpenChange,
  onAlign,
  onCompare,
}: PdfCompareDialogProps & { initialRequest: CompareRequest }) {
  const [request, setRequest] = useState(initialRequest)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  // Closing the dialog cancels a running compare.
  useEffect(() => () => abort.current?.abort(), [])
  const running = progress !== null
  const plan = comparePlan(documents, request)
  const problem = typeof plan === 'string' ? plan : null
  const olderIsVersion = compareOlderIsVersion(documents, request)
  // A project pair marks nothing: the option is not offered.
  const projectPair =
    isProjectSide(documents, request.older.documentId) ||
    isProjectSide(documents, request.newer.documentId)

  const change = (next: Partial<CompareRequest>) => {
    setRequest((current) => ({ ...current, ...next }))
    setError(null)
  }
  const option = (next: Partial<CompareOptions>) =>
    change({ options: { ...request.options, ...next } })

  const run = async () => {
    if (running || typeof plan === 'string') return
    const controller = new AbortController()
    abort.current = controller
    setError(null)
    setProgress({ done: 0, total: plan.pairs.length })
    try {
      const refusal = await onCompare(request, {
        signal: controller.signal,
        onProgress: (done, total) => {
          if (!controller.signal.aborted) setProgress({ done, total })
        },
      })
      if (controller.signal.aborted) return
      // With the clouds' re-render (a transition, `runCompare`'s `apply`), so the dialog closes in
      // the same commit as the clouds appear rather than forcing that render to finish at once.
      startTransition(() => {
        setProgress(null)
        if (refusal) setError(refusal)
        else onOpenChange(false)
      })
    } catch (caught) {
      if (controller.signal.aborted) return
      setProgress(null)
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      if (abort.current === controller) abort.current = null
    }
  }
  const cancelRun = () => {
    abort.current?.abort()
    abort.current = null
    setProgress(null)
  }

  return (
    <>
      <PdfDialogBody>
        <RadioTab
          size="sm"
          aria-label="Compare"
          className="self-start"
          value={request.mode}
          onValueChange={(mode) => change({ mode: mode as CompareMode })}
        >
          <RadioTabItem value="pages" data-testid="compare-mode-pages" disabled={running}>
            Pages
          </RadioTabItem>
          <RadioTabItem value="documents" data-testid="compare-mode-documents" disabled={running}>
            Documents
          </RadioTabItem>
        </RadioTab>
        <FieldPanel orientation="horizontal" defaultLabelWidth={110} className="min-w-0 px-1.5">
          {(['newer', 'older'] as const).map((side) => (
            <FieldPanelRow key={side} title={side === 'newer' ? 'Newer' : 'Older'}>
              <SideChoice
                side={side}
                documents={documents}
                value={request[side]}
                pages={request.mode === 'pages'}
                disabled={running}
                onChange={(ref) => change({ [side]: ref })}
              />
            </FieldPanelRow>
          ))}
        </FieldPanel>
        {typeof plan !== 'string' && (
          <PairList
            pairs={plan.pairs}
            unmatchedOlder={plan.unmatchedOlder.map((page) => page.label)}
            unmatchedNewer={plan.unmatchedNewer.map((page) => page.label)}
            olderId={plan.older.documentId}
            newerId={plan.newer.documentId}
            done={progress?.done ?? null}
            disabled={running}
            alignDisabled={olderIsVersion}
            onAlign={onAlign}
          />
        )}
        <FieldPanel orientation="horizontal" defaultLabelWidth={110} className="min-w-0 px-1.5">
          <FieldPanelRow title="Sensitivity">
            <FieldInputAdapter
              kind="select"
              aria-label="Sensitivity"
              value={request.options.sensitivity}
              disabled={running}
              onValueChange={(value) => option({ sensitivity: value as PdfCompareSensitivity })}
            >
              {SENSITIVITIES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </FieldInputAdapter>
          </FieldPanelRow>
          <PdfPaperLengthField
            label="Minimum change"
            ariaLabel="Minimum change size"
            state={{ value: request.options.minChangeMm, mixed: false }}
            min={0}
            max={1000}
            disabled={running}
            onCommit={(minChangeMm) => (option({ minChangeMm }), null)}
          />
          <FieldPanelRow title="Colors">
            <div className="flex items-center gap-3 text-xs">
              {(
                [
                  ['addedColor', 'Added'],
                  ['removedColor', 'Removed'],
                ] as const
              ).map(([key, label]) => (
                <span key={key} className="flex items-center gap-1.5">
                  <PdfColorPopover
                    label={`${label} color`}
                    state={{ value: request.options[key], mixed: false }}
                    disabled={running}
                    triggerClassName="h-7 w-7 justify-center px-0"
                    onCommit={(color) => {
                      if (color) option({ [key]: color })
                      return null
                    }}
                    onError={setError}
                  >
                    {(value) => (
                      <span
                        aria-hidden="true"
                        className="size-4 shrink-0 rounded-full border border-primary-300"
                        style={{ background: value ?? 'transparent' }}
                      />
                    )}
                  </PdfColorPopover>
                  {label}
                </span>
              ))}
            </div>
          </FieldPanelRow>
          <PdfPaperLengthField
            label="Cloud line"
            ariaLabel="Cloud line width"
            state={{ value: request.options.lineWidthMm, mixed: false }}
            min={0.05}
            max={10}
            disabled={running}
            onCommit={(lineWidthMm) => (option({ lineWidthMm }), null)}
          />
          <PdfPaperLengthField
            label="Cloud scallop"
            ariaLabel="Cloud scallop length"
            state={{ value: request.options.arcLengthMm, mixed: false }}
            min={1}
            max={100}
            disabled={running}
            onCommit={(arcLengthMm) => (option({ arcLengthMm }), null)}
          />
        </FieldPanel>
        <div className="flex items-center gap-2 text-sm">
          {!projectPair && (
            <>
              <Checkbox
                id="pdf-compare-mark-older"
                aria-label="Also mark the older sheet"
                disabled={running || olderIsVersion}
                title={olderIsVersion ? 'An earlier version is read-only.' : undefined}
                checked={request.options.markOlder && !olderIsVersion}
                onCheckedChange={(on) => option({ markOlder: on === true })}
              />
              <label htmlFor="pdf-compare-mark-older">Also mark the older sheet</label>
            </>
          )}
          <span className="ml-auto truncate text-xs text-muted-foreground" data-compare-status>
            {progress
              ? `Comparing page pair ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
              : (problem ??
                (typeof plan !== 'string'
                  ? `${plan.pairs.length} ${plan.pairs.length === 1 ? 'page pair' : 'page pairs'}`
                  : ''))}
          </span>
        </div>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        cancelLabel={running ? 'Stop' : 'Cancel'}
        onCancel={running ? cancelRun : () => onOpenChange(false)}
        submitLabel={running ? 'Comparing…' : 'Compare'}
        onSubmit={() => void run()}
        submitDisabled={running || !!problem}
      />
    </>
  )
}

/** The page pairs with their alignment and progress; in Documents mode the unmatched pages. */
function PairList({
  pairs,
  unmatchedOlder,
  unmatchedNewer,
  olderId,
  newerId,
  done,
  disabled,
  alignDisabled,
  onAlign,
}: {
  pairs: readonly ComparePlanPair[]
  unmatchedOlder: readonly string[]
  unmatchedNewer: readonly string[]
  olderId: string
  newerId: string
  /** Pairs finished in the running job; null when idle. */
  done: number | null
  disabled: boolean
  /** The older page is an earlier version: Align pages picks current pages only. */
  alignDisabled?: boolean
  onAlign: (pair: PdfAlignPagesRequest) => void
}) {
  return (
    <div className="flex flex-col gap-1">
      <ol className="flex flex-col gap-1" aria-label="Page pairs" data-testid="compare-pairs">
        {pairs.map((pair, index) => (
          <li
            key={`${pair.older.id}>${pair.newer.id}`}
            className="flex min-w-0 items-center gap-2 text-xs"
            data-compare-pair={index}
          >
            <span className="w-40 shrink-0 truncate">
              {pair.newer.label} ← {pair.older.label}
            </span>
            <span className="w-16 shrink-0 text-muted-foreground">
              {pair.by === 'label' ? 'By label' : pair.by === 'order' ? 'By order' : ''}
            </span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {pair.aligned ? transformText(pair.transform) : 'Lower-left corners together'}
            </span>
            {done !== null && (
              <span className="shrink-0 text-muted-foreground" data-compare-pair-state>
                {index < done ? 'Done' : index === done ? 'Comparing…' : 'Waiting'}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled || alignDisabled}
              aria-label={`Align ${pair.older.label} to ${pair.newer.label}`}
              onClick={() =>
                onAlign({
                  older: { documentId: olderId, pageId: pair.older.id },
                  newer: { documentId: newerId, pageId: pair.newer.id },
                })
              }
            >
              Align pages…
            </Button>
          </li>
        ))}
      </ol>
      {(unmatchedOlder.length > 0 || unmatchedNewer.length > 0) && (
        <p className="text-xs text-muted-foreground" data-testid="compare-unmatched">
          {[
            unmatchedNewer.length
              ? `Newer pages without a match: ${unmatchedNewer.join(', ')}`
              : '',
            unmatchedOlder.length
              ? `Older pages without a match: ${unmatchedOlder.join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('. ')}
        </p>
      )}
    </div>
  )
}

/** A side's document and, comparing pages, its page. */
function SideChoice({
  side,
  documents,
  value,
  pages,
  disabled,
  onChange,
}: {
  side: 'newer' | 'older'
  documents: readonly PdfDocument[]
  value: PdfAlignedPageRef
  pages: boolean
  disabled: boolean
  onChange: (ref: PdfAlignedPageRef) => void
}) {
  const document = documents.find((d) => d.documentId === value.documentId)
  const name = side === 'newer' ? 'Newer' : 'Older'
  return (
    <div className="flex min-w-0 items-center gap-2">
      <FieldInputAdapter
        kind="select"
        aria-label={`${name} document`}
        className="min-w-0 flex-1"
        disabled={disabled}
        value={value.documentId}
        onValueChange={(documentId) => {
          const next = documents.find((d) => d.documentId === documentId)
          if (next?.pages.length) onChange({ documentId, pageId: next.pages[0].id })
        }}
      >
        {documents.map((d) => (
          <option key={d.documentId} value={d.documentId}>
            {d.name}
          </option>
        ))}
      </FieldInputAdapter>
      {pages && (
        <FieldInputAdapter
          kind="select"
          aria-label={`${name} page`}
          className="w-28 shrink-0"
          disabled={disabled}
          value={value.pageId}
          onValueChange={(pageId) => onChange({ documentId: value.documentId, pageId })}
        >
          {(document?.pages ?? []).map((p, i) => (
            <option key={p.id} value={p.id}>
              {p.label || String(i + 1)}
            </option>
          ))}
          {/* The older side may be an earlier version (slip sheets, S5). */}
          {side === 'older' &&
            document &&
            pageVersionsOf(document).map((p) => (
              <option key={p.id} value={p.id}>
                {`${p.label} (earlier version)`}
              </option>
            ))}
        </FieldInputAdapter>
      )}
    </div>
  )
}
