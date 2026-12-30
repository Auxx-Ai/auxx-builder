/**
 * Copy scale from… (PDF scales across pages): the Pages panel's and the Measure menu's command, and
 * the Scales dialog's Copy to pages… and Copy region to pages…. A small dialog: **From page**
 * (pages with a page scale or regions, by label and scale), **Copy** (Page scale, Scale regions,
 * both ticked; or the one region asked for), Replace regions of the same name, and the page picker
 * for the target pages. One undo step for every target (`copyScaleMutation`); pages refused for
 * their regions are listed with the reason while the others keep the copy.
 */
import { useState } from 'react'
import { Checkbox } from '../../../ui/components/checkbox'
import { toast } from '../../../ui/components/sonner'
import { FieldInputAdapter } from '../../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../../ui/field-panel'
import { unitFamily } from '../../../units/length'
import { PdfPagePicker } from '../../app/page-picker'
import { type PdfPageTarget, resolvePageTarget } from '../../commands/page-target'
import {
  copyRefusalText,
  copyScaleMutation,
  type PdfCopyScaleReport,
} from '../../commands/scale-pages'
import type { PdfRunCommand } from '../../inspector/run-command'
import type { PdfDocument } from '../../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../../settings/dialog-parts'
import { measureLengthFormat, pdfScaleLabel } from '../format'
import { pageRegions, pageScaleOf } from '../regions'

/** What opens the dialog. */
export interface PdfCopyScaleRequest {
  /** The page copied from; absent: the current page when it has a scale, else the first that has. */
  sourcePageId?: string
  /** Copy only these regions of the source (Copy region to pages…). */
  regionIds?: readonly string[]
  /** Copy the page scale (default true; false for Copy region to pages…). */
  pageScale?: boolean
  /** Copy the regions (default true; false for a page scale's Copy to pages…). */
  regions?: boolean
  /** The target picker's first value. */
  target: PdfPageTarget
  /** Selected pages of this dialog (a Pages panel row outside the selection); else the panel's. */
  selectedPageIds?: readonly string[]
}

export interface PdfCopyScaleDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: PdfDocument
  request: PdfCopyScaleRequest | null
  run: PdfRunCommand
  /** This page of the picker. */
  currentPageId: string | null
  /** The Pages panel's selection. */
  selectedPageIds?: readonly string[]
}

/** The pages that have a page scale or regions: "A-101 · 1/4″ = 1′-0″ · 2 regions". */
export function copySourceOptions(document: PdfDocument): { pageId: string; label: string }[] {
  return document.pages.flatMap((page) => {
    const scale = pageScaleOf(document, page.id)
    const regions = pageRegions(document, page.id).length
    if (!scale && !regions) return []
    const parts = [page.label]
    if (scale)
      parts.push(
        pdfScaleLabel(scale.ratio, unitFamily(measureLengthFormat(scale.format).displayUnits)),
      )
    if (regions) parts.push(regions === 1 ? '1 region' : `${regions} regions`)
    return [{ pageId: page.id, label: parts.join(' · ') }]
  })
}

export function PdfCopyScaleDialog(props: PdfCopyScaleDialogProps) {
  const regionOnly = !!props.request?.regionIds?.length
  return (
    <PdfDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={regionOnly ? 'Copy region to pages' : 'Copy scale'}
      description="Copy a page's scale or scale regions to other pages, in one undo step."
    >
      {props.open && props.request && <CopyContents {...props} request={props.request} />}
    </PdfDialog>
  )
}

function CopyContents({
  document,
  request,
  run,
  onOpenChange,
  currentPageId,
  selectedPageIds = [],
}: PdfCopyScaleDialogProps & { request: PdfCopyScaleRequest }) {
  const sources = copySourceOptions(document)
  const initialSource =
    request.sourcePageId ??
    sources.find((option) => option.pageId === currentPageId)?.pageId ??
    sources[0]?.pageId ??
    ''
  const [sourcePageId, setSourcePageId] = useState(initialSource)
  const [copyScale, setCopyScale] = useState(request.pageScale ?? true)
  const [copyRegions, setCopyRegions] = useState(request.regions ?? true)
  const [replace, setReplace] = useState(false)
  const [target, setTarget] = useState<PdfPageTarget>(request.target)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<PdfCopyScaleReport | null>(null)
  const selected = request.selectedPageIds ?? selectedPageIds
  const regionIds = request.regionIds?.length ? request.regionIds : undefined
  const regionNames = regionIds
    ? pageRegions(document, sourcePageId)
        .filter((region) => regionIds.includes(region.id))
        .map((region) => region.region.name)
    : []
  const sourceLabel = document.pages.find((page) => page.id === sourcePageId)?.label ?? ''

  if (report) {
    const labels = new Map(document.pages.map((page) => [page.id, page.label]))
    return (
      <>
        <PdfDialogBody>
          <p className="text-sm" role="status" data-testid="pdf-copy-scale-result">
            Copied to{' '}
            {report.copiedPageIds.length === 1 ? '1 page' : `${report.copiedPageIds.length} pages`}:{' '}
            {report.copiedPageIds.map((id) => labels.get(id) ?? id).join(', ')}.
          </p>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">Not copied to</p>
            <ul className="flex flex-col gap-0.5 text-sm" aria-label="Refused pages">
              {report.refused.map((refusal) => (
                <li key={refusal.pageId}>{copyRefusalText(refusal)}</li>
              ))}
            </ul>
          </div>
        </PdfDialogBody>
        <PdfDialogActions cancelLabel="Done" onCancel={() => onOpenChange(false)} />
      </>
    )
  }

  const submit = () => {
    if (!sourcePageId) return setError('No page has a scale to copy.')
    const pages = resolvePageTarget(document, target, {
      currentPageId: currentPageId ?? sourcePageId,
      selectedPageIds: selected,
    })
    if (!pages.ok) return setError(pages.error)
    let last: PdfCopyScaleReport | null = null
    const refusal = run(
      copyScaleMutation(
        sourcePageId,
        pages.pageIds,
        {
          pageScale: regionIds ? false : copyScale,
          regions: regionIds ? true : copyRegions,
          ...(regionIds ? { regionIds } : {}),
          replaceSameName: replace,
        },
        { onReport: (next) => (last = next) },
      ),
    )
    if (refusal) return setError(refusal)
    const done = last as PdfCopyScaleReport | null
    if (done?.refused.length) {
      setReport(done)
      return
    }
    const count = done?.copiedPageIds.length ?? 0
    toast.success(count === 1 ? 'Copied to 1 page.' : `Copied to ${count} pages.`)
    onOpenChange(false)
  }

  return (
    <>
      <PdfDialogBody>
        <FieldPanel orientation="horizontal" defaultLabelWidth={120} className="px-1.5 py-0.5">
          <FieldPanelRow title="From page">
            <FieldInputAdapter
              kind="select"
              aria-label="From page"
              value={sourcePageId}
              disabled={!!regionIds || sources.length === 0}
              onValueChange={(pageId) => {
                setSourcePageId(pageId)
                setError(null)
              }}
            >
              {sources.length === 0 ? (
                <option value="">No page has a scale</option>
              ) : (
                sources.map((option) => (
                  <option key={option.pageId} value={option.pageId}>
                    {option.label}
                  </option>
                ))
              )}
            </FieldInputAdapter>
          </FieldPanelRow>
          {regionIds ? (
            <FieldPanelRow title="Copy">
              <span className="truncate text-sm">
                {regionNames.join(', ')} of page {sourceLabel}
              </span>
            </FieldPanelRow>
          ) : (
            <>
              <FieldPanelRow title="Page scale">
                <Checkbox
                  aria-label="Page scale"
                  checked={copyScale}
                  onCheckedChange={(on) => {
                    setCopyScale(on === true)
                    setError(null)
                  }}
                />
              </FieldPanelRow>
              <FieldPanelRow title="Scale regions">
                <Checkbox
                  aria-label="Scale regions"
                  checked={copyRegions}
                  onCheckedChange={(on) => {
                    setCopyRegions(on === true)
                    setError(null)
                  }}
                />
              </FieldPanelRow>
            </>
          )}
          {(regionIds || copyRegions) && (
            <FieldPanelRow
              title="Replace same name"
              description="Replace a target page's regions that have the same name, instead of refusing the page."
            >
              <Checkbox
                aria-label="Replace regions of the same name"
                checked={replace}
                onCheckedChange={(on) => setReplace(on === true)}
              />
            </FieldPanelRow>
          )}
          <FieldPanelRow title="To">
            <PdfPagePicker
              value={target}
              onChange={(next) => {
                setTarget(next)
                setError(null)
              }}
              selectedCount={selected.length}
              selectedPageIds={selected}
              label="Copy to"
              rangeLabel="Pages to copy to"
            />
          </FieldPanelRow>
        </FieldPanel>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel="Copy"
        submitDisabled={sources.length === 0}
        onSubmit={submit}
      />
    </>
  )
}
