/**
 * One Inspect window's card on the active page: the card once its result is read, else the reading
 * or error line. Its handlers act on the inspect session, the running tool (Outline) and the
 * drawing index (Analyze).
 */
import { toast } from '../../../ui/components/sonner'
import type { DocumentIndex } from '../../drawing-index/index-view'
import type {
  InspectEvidence,
  InspectItem,
  InspectUnreadPage,
} from '../../drawing-index/inspect-types'
import type { DrawingIndexControls } from '../../drawing-index/use-drawing-index'
import type { PdfHostedTool } from '../../tools/common'
import type { PdfToolHost } from '../../tools/host'
import { inspectionActionReason } from '../../tools/inspect/inspect-actions'
import { InspectCard, type InspectCardProps } from '../../tools/inspect/inspect-card'
import type { useInspectHold } from '../../tools/inspect/inspect-hold'
import type { InspectSessionEntry, useInspectSession } from '../../tools/inspect/inspect-session'
import {
  type InspectWindow,
  PDF_INSPECT_TOOL_ID,
  pdfInspectOutlineTool,
} from '../../tools/inspect/inspect-tool'
import type { useInspectTakeoff } from '../../tools/inspect/use-inspect-takeoff'
import type { HiddenDrawing } from '../use-hidden-drawing'

export interface InspectCardHostProps {
  entry: InspectSessionEntry
  inspections: ReturnType<typeof useInspectSession>
  formatLength: (mm: number) => string
  formatArea: (mm2: number) => string
  /** The index the card's view list reads (`indexData.navigation ?? indexData.documents`). */
  levelIndexes: readonly DocumentIndex[]
  toolHost: Pick<PdfToolHost, 'toolId' | 'send'>
  inspectHold: Pick<ReturnType<typeof useInspectHold>, 'held' | 'release'>
  setOneOff: (run: { tool: PdfHostedTool<unknown> }) => void
  setTool: (tool: typeof PDF_INSPECT_TOOL_ID) => void
  openInspectEvidence: (evidence: InspectEvidence) => void
  readInspectLevels: (pages: readonly InspectUnreadPage[]) => void
  chooseScale: (pageId: string) => unknown
  runInspectAction: InspectCardProps['onAction']
  openHideSimilar: (window: InspectWindow, item: InspectItem) => void
  indexControls: Pick<DrawingIndexControls, 'analyze'>
  inspectTakeoff: Pick<ReturnType<typeof useInspectTakeoff>, 'cardProps'>
  hiddenDrawing: Pick<HiddenDrawing, 'presetReason'>
  /** A project is open (`indexData.set`): findings can be saved. */
  hasSet: boolean
}

export function InspectCardHost(props: InspectCardHostProps) {
  const { entry, inspections, toolHost, inspectHold } = props
  if (!entry.result)
    return (
      <div
        role={entry.error ? 'alert' : 'status'}
        className="rounded border bg-popover p-3 text-xs"
      >
        {entry.error ?? 'Reading inspection…'}
      </div>
    )
  return (
    <InspectCard
      result={entry.result}
      loading={entry.loading}
      error={entry.error}
      pinned={entry.pinned}
      currentHistoryId={entry.id}
      history={inspections.entries
        .filter((e) => e.result)
        .map((e) => ({
          id: e.id,
          label: e.result!.items[0]?.label ?? e.result!.place.sheet ?? 'Inspection',
        }))}
      compare={inspections.compare}
      formatLength={props.formatLength}
      formatArea={props.formatArea}
      viewOptions={props.levelIndexes
        .find((index) => index.documentId === entry.result!.place.documentId)
        ?.sheets?.find((sheet) => sheet.pageId === entry.window.pageId)
        ?.views?.map((view) => ({
          id: view.entryId,
          label: view.title ?? view.number ?? view.entryId,
        }))}
      selectedViewId={entry.refinements.viewId}
      scale={entry.refinements.realMmPerPaperMm}
      onClose={() => inspections.session.close(entry.id)}
      onPin={() => inspections.session.pin(entry.id)}
      onCopy={(text) =>
        void navigator.clipboard.writeText(text).catch(() => toast.error('Copy failed.'))
      }
      onEvidence={(e) => inspections.session.setEvidence(e)}
      onOpen={props.openInspectEvidence}
      onExclude={(id) => inspections.session.exclude(entry.id, id)}
      onCompare={(id) => {
        const item =
          entry.result?.items.find((i) => i.id === id) ??
          inspections.compare.find((i) => i.id === id)
        if (item) inspections.session.compareItem(item)
      }}
      onHistory={(id) => inspections.session.openHistory(id)}
      onRefine={(mode, itemId) => {
        if (mode === 'cycle') return inspections.session.cycle(entry.id)
        const item = entry.result?.items.find((i) => i.id === itemId)
        if (mode === 'outline') {
          if (toolHost.toolId === PDF_INSPECT_TOOL_ID && !inspectHold.held)
            toolHost.send({
              type: 'typed',
              input: { field: 'inspect.outline', value: entry.id },
            })
          else {
            // After a hold: Inspect goes on as the ordinary tool.
            inspectHold.release()
            props.setOneOff({
              tool: pdfInspectOutlineTool(entry.window) as unknown as PdfHostedTool<unknown>,
            })
            props.setTool(PDF_INSPECT_TOOL_ID)
          }
          toast.info('Pick outline corners on the page, then press Enter.')
        } else if (item?.candidateTags?.[0])
          inspections.session.refine(entry.id, {
            tagId: item.candidateTags[0].id,
          })
      }}
      onChooseTag={(_itemId, tagId) => inspections.session.refine(entry.id, { tagId })}
      onScale={(ratio) => inspections.session.refine(entry.id, { realMmPerPaperMm: ratio })}
      onView={(viewId) => inspections.session.refine(entry.id, { viewId })}
      onAnalyze={() => {
        toast.info('Analyzing this sheet…')
        void props.indexControls
          .analyze(entry.result!.place.documentId, {
            pageIds: [entry.window.pageId],
            firstPageId: entry.window.pageId,
          })
          .then((reason) => {
            if (reason) toast.error(reason)
          })
      }}
      onReadLevels={() => {
        toast.info('Reading the other sheets…')
        props.readInspectLevels(entry.result?.unreadPages ?? [])
      }}
      onCalibrate={() => props.chooseScale(entry.window.pageId)}
      onAction={props.runInspectAction}
      takeoff={props.inspectTakeoff.cardProps(entry.result!)}
      onHideSimilar={(item) => props.openHideSimilar(entry.window, item)}
      hideSimilarReason={props.hiddenDrawing.presetReason(entry.window.pageId)}
      actionState={(action, item) => {
        const reason =
          inspectionActionReason(action, item) ??
          ((action === 'issue' || action === 'correct') && !props.hasSet
            ? 'Open a project to save findings.'
            : null)
        return { disabled: !!reason, reason: reason ?? undefined }
      }}
    />
  )
}
