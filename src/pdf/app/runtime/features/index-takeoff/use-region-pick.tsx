/**
 * Pick region, Not an edge and the region review strip, at the root's place of `fillPick`: a click
 * on the pages (the region review's first, then a match line), Accept of a pick, the edge rules
 * saved in the project with the Ignore similar chip, the re-reads when the edge rules or the tab's
 * masks change, and the strip. Effects keep their dependency lists.
 */
import { useEffect, useRef, useState } from 'react'
import type { Point2 } from '../../../../../geometry/vec2'
import type { SetEdgeIgnore, SetRegionEdges } from '../../../../../persistence/set-region-edges'
import { toast } from '../../../../../ui/components/sonner'
import {
  EdgeIgnoreChip,
  type EdgeIgnoreChipState,
} from '../../../../drawing-index/edge-ignore-chip'
import { EDGE_CLASS_LABELS } from '../../../../drawing-index/edges-overlay'
import { newIgnoreId, signatureLabel, withIgnore } from '../../../../drawing-index/region-edges'
import {
  logRegionCorrections,
  pickChoice,
  pickStateOf,
  pickTakeoff,
  type RegionPickState,
} from '../../../../drawing-index/region-pick'
import { regionChecks, thicknessGroups } from '../../../../drawing-index/region-review'
import { RegionReviewStrip, selectedProposal } from '../../../../drawing-index/region-review-strip'
import type { RegionPage } from '../../../../drawing/regions'
import { edgeSegmentAt, notAnEdgeTarget } from '../../../../drawing/edge-overlay'
import { pageDocumentOf } from '../../../../store/store-index'
import { FILL_RELOAD_FIELD, NOT_AN_EDGE_PX, PDF_FILL_AREA_TOOL_ID } from '../../../../tools/fill'
import { PDF_PAINT_BUCKET_TOOL_ID } from '../../../../tools/paint-bucket'
import { markupAuthor, refuseOr, typed } from '../../../app-helpers'
import type {
  ActiveStore,
  Confirm,
  GoToPage,
  HiddenDrawing,
  IndexControls,
  IndexData,
  Levels,
  PdfDocument,
  RegionReview,
  RunFor,
  SheetStores,
  ToolHost,
} from './root-types'
import type { useIndexOverlays } from './use-index-overlays'
import type { useRegionReviewCommands } from './use-region-review'

type Overlays = ReturnType<typeof useIndexOverlays>
type RegionCommands = ReturnType<typeof useRegionReviewCommands>

export interface RegionPickInput {
  activeId: string | null
  activeDocument: PdfDocument | null
  activeStore: ActiveStore
  activeView: () => PdfDocument | null | undefined
  sheetStores: SheetStores
  indexData: IndexData
  indexControls: IndexControls
  regionReview: RegionReview
  regionPageOf: RegionCommands['regionPageOf']
  detectRegions: RegionCommands['detectRegions']
  acceptRegions: RegionCommands['acceptRegions']
  rejectRegionProposals: RegionCommands['rejectRegionProposals']
  regionIndex: Overlays['regionIndex']
  regionIndexes: Overlays['regionIndexes']
  regionReviewProposals: Overlays['regionReviewProposals']
  edgeRulesKey: string
  reviewEdgesPageId: string | null
  fillEdgePage: Overlays['fillEdgePage']
  hiddenDrawing: HiddenDrawing
  levels: Levels
  runFor: RunFor
  confirm: Confirm
  /** Declared later in the root: pass it as a getter. */
  readonly goToPage: GoToPage
  toolHost: ToolHost
  fillSource: { forget(documentId: string): void }
  /** The active tab's presentation: its masks (`hiddenDrawing.masksOf`) are read in this render. */
  activePresentationId: string | null
}

export function useRegionPick(input: RegionPickInput) {
  const { activeId, activeDocument, activeStore, activeView, sheetStores, indexData } = input
  const { indexControls, regionReview, regionPageOf, detectRegions, regionIndex } = input
  const { regionIndexes, regionReviewProposals, edgeRulesKey, reviewEdgesPageId } = input
  const { fillEdgePage, hiddenDrawing, levels, runFor, confirm, toolHost } = input
  // `goToPage` is declared later in the root: read when called.
  const goToPage: GoToPage = (...args) => input.goToPage(...args)
  const { fillSource, activePresentationId } = input
  const acceptRegions = input.acceptRegions
  const rejectRegionProposals = input.rejectRegionProposals
  const fillPick = async (
    pageId: string,
    at: Point2,
    previous: Pick<RegionPickState, 'gapsM' | 'edges' | 'choice'> | null,
  ) => {
    if (!activeId) return
    const page = await regionPageOf(activeId, pageId)
    if (!page) return regionReview.update({ message: 'This page could not be read.' })
    const { pickRegion } = await import('../../../../drawing/regions')
    const result = pickRegion(page, at, {
      ...(previous?.gapsM ? { maxChordRealMm: previous.gapsM * 1000 } : {}),
      ...(previous?.edges.length ? { extraEdges: previous.edges } : {}),
    })
    if (!result)
      return regionReview.update({
        message: 'Click inside a face, not on a line.',
        pick: null,
      })
    regionReview.update({
      message: null,
      pick: pickStateOf(result, pageId, at, regionIndex?.regions ?? [], previous),
    })
  }
  /** A click on the active PDF's page: the region review's first, then a match line. */
  const indexPagePoint = (
    pageId: string,
    point: Point2,
    modifiers?: { alt: boolean; mmPerPixel: number },
  ): boolean =>
    (!!modifiers && hiddenDrawing.revealPoint(pageId, point, modifiers.mmPerPixel)) ||
    regionPagePoint(pageId, point, modifiers) ||
    (!modifiers?.alt && !!modifiers && levels.pagePoint(pageId, point, modifiers.mmPerPixel))
  const regionPagePoint = (
    pageId: string,
    point: Point2,
    modifiers?: { alt: boolean; mmPerPixel: number },
  ): boolean => {
    const state = regionReview.state
    // Not an edge (S9): Alt-click on a line with the Edges overlay on.
    if (state.open && state.showEdges && modifiers?.alt && activeId) {
      void notAnEdgeAt(activeId, pageId, point, NOT_AN_EDGE_PX * modifiers.mmPerPixel)
      return true
    }
    if (!state.open || !state.picking) return false
    if (state.drawingEdge && state.pick) {
      if (pageId !== state.pick.pageId) return true
      if (!state.edgeStart) {
        regionReview.update({ edgeStart: { pageId, at: point } })
        return true
      }
      const edges = [...state.pick.edges, { a: state.edgeStart.at, b: point }]
      regionReview.update({ edgeStart: null })
      void fillPick(state.pick.pageId, state.pick.at, { ...state.pick, edges })
      return true
    }
    void fillPick(pageId, point, null)
    return true
  }
  const acceptPick = async () => {
    const pick = regionReview.state.pick
    if (!activeId || !pick) return 'Pick a region first.'
    const author = await markupAuthor()
    const current = activeView()
    if (!current) return 'The PDF was closed.'
    const groups = thicknessGroups(
      regionReviewProposals.filter((proposal) => !proposal.rejected),
      current,
      regionReview.state.mapping,
    )
    const selected = selectedProposal(regionReviewProposals, regionReview.state)
    const plan = pickTakeoff(
      current,
      pick,
      pickChoice(pick, selected),
      groups,
      regionReview.state.mapping,
      regionIndex?.openings ?? [],
      { author, now: new Date().toISOString() },
    )
    if (typeof plan === 'string') return plan
    if (!plan.mutate) return plan.report.skipped[0]?.reason ?? 'Nothing to accept.'
    const refusal = runFor(activeId)(plan.mutate)
    if (refusal) return refusal
    logRegionCorrections([
      {
        at: new Date().toISOString(),
        documentId: pageDocumentOf(activeStore, pick.pageId) ?? activeId,
        pageId: pick.pageId,
        kind: 'pick',
        text: pick.from?.text ?? pickChoice(pick, selected) ?? '',
        detail: [
          pick.gapsM ? `gaps ${pick.gapsM} m` : null,
          pick.edges.length ? `${pick.edges.length} edges drawn` : null,
        ]
          .filter(Boolean)
          .join(', '),
      },
    ])
    regionReview.update({ pick: null, drawingEdge: false, edgeStart: null })
    return null
  }
  // Not an edge and Ignore similar (S9): saved in the project as one undo step of its history, each
  // written to the correction log with its signature (R13); the readers read again (below).
  const [edgeChip, setEdgeChip] = useState<EdgeIgnoreChipState | null>(null)
  const saveEdgeRules = async (
    label: string,
    change: (edges: SetRegionEdges | undefined) => SetRegionEdges,
  ): Promise<string | null> => {
    let outcome = await indexControls.editRegionEdges(label, change)
    if (!outcome.ok && 'needsSet' in outcome) {
      const answer = await confirm({
        title: 'Make a project',
        description: `Ignored lines are kept in a project, so every page and tool reads them. Make “${outcome.needsSet}” holding this PDF?`,
        confirmText: 'Make project',
      })
      if (answer !== true) return null
      const refusal = await indexControls.makeSet()
      if (refusal) return refusal
      outcome = await indexControls.editRegionEdges(label, change)
    }
    return outcome.ok
      ? null
      : 'reason' in outcome
        ? outcome.reason
        : 'The project could not be changed.'
  }
  const notAnEdge = async (viewId: string, pageId: string, segment: number, read: RegionPage) => {
    // The ignore, the log and the chip name the page's own document (a project tab's sheet file),
    // the document the readers key the edge rules by.
    const documentId = pageDocumentOf(sheetStores.storeFor(viewId), pageId) ?? viewId
    const target = notAnEdgeTarget(read, segment)
    const className = EDGE_CLASS_LABELS.find(([name]) => name === target.className)?.[1] ?? 'Line'
    const label = target.signature.startsWith('shape:')
      ? `${className} symbol`
      : `${className} line`
    const now = new Date().toISOString()
    const ignore: SetEdgeIgnore = {
      id: newIgnoreId(),
      documentId,
      pageId,
      segments: target.segments,
      label,
      createdAt: now,
    }
    const refusal = await saveEdgeRules('Not an edge', (edges) => withIgnore(edges, ignore))
    if (refuseOr(refusal)) return
    logRegionCorrections([
      {
        at: now,
        documentId,
        pageId,
        kind: 'ignore',
        text: label,
        detail: `lines, ${target.className}`,
        signature: target.signature,
      },
    ])
    setEdgeChip({ documentId, pageId, label, signature: target.signature })
  }
  const notAnEdgeRef = useRef(notAnEdge)
  notAnEdgeRef.current = notAnEdge
  /** Not an edge at a point of the page (Alt-click, right-click): the line nearest, if any. */
  const notAnEdgeAt = async (
    documentId: string,
    pageId: string,
    point: Point2,
    toleranceMm: number,
  ) => {
    const fillPage =
      fillEdgePage?.pageId === pageId && documentId === activeId ? fillEdgePage.read() : null
    const read = fillPage ?? (await regionPageOf(documentId, pageId))
    if (!read) return void toast.error('This page could not be read.')
    const segment = edgeSegmentAt(read, point, toleranceMm)
    if (segment === null) return void toast.info('No line here: click on a line.')
    await notAnEdge(documentId, pageId, segment, read)
  }
  const ignoreSimilar = async (scope: 'page' | 'set') => {
    const chip = edgeChip
    if (!chip) return
    const now = new Date().toISOString()
    const ignore: SetEdgeIgnore = {
      id: newIgnoreId(),
      ...(scope === 'page' ? { documentId: chip.documentId, pageId: chip.pageId } : {}),
      signature: chip.signature,
      label: signatureLabel(chip.signature),
      createdAt: now,
    }
    const refusal = await saveEdgeRules(
      scope === 'page' ? 'Ignore similar on this page' : 'Ignore similar in the Project',
      (edges) => withIgnore(edges, ignore),
    )
    if (refuseOr(refusal)) return
    logRegionCorrections([
      {
        at: now,
        documentId: chip.documentId,
        pageId: chip.pageId,
        kind: 'ignore',
        text: ignore.label ?? chip.label,
        detail: scope,
        signature: chip.signature,
      },
    ])
    setEdgeChip({ ...chip, similar: scope })
  }
  const reloadFillTool = () => {
    if (toolHost.toolId === PDF_FILL_AREA_TOOL_ID || toolHost.toolId === PDF_PAINT_BUCKET_TOOL_ID)
      toolHost.send(typed(FILL_RELOAD_FIELD, true))
  }
  // The edge rules changed (here, in the Project panel, by undo): Fill area's page and maps and the
  // review's regions are read again; pages read before keep their entries until then.
  const edgeRulesSeen = useRef(edgeRulesKey)
  // The dependency list kept as in pdf-app.tsx (key-string, guarded by `edgeRulesSeen`).
  useEffect(() => {
    if (edgeRulesSeen.current === edgeRulesKey) return
    edgeRulesSeen.current = edgeRulesKey
    if (activeId) fillSource.forget(activeId)
    reloadFillTool()
    if (regionReview.state.open && activeId) detectRegions(regionReview.state.pageIds)
  }, [edgeRulesKey])
  // What the tab hides changed: the same, with no new reading (`createFillAreaSource`). The masks
  // are this render's (`masksOf` keeps their identity while they stay), not a ref's.
  const fillMasks = activePresentationId ? hiddenDrawing.masksOf(activePresentationId) : null
  const fillMasksSeen = useRef(fillMasks)
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    if (fillMasksSeen.current === fillMasks) return
    fillMasksSeen.current = fillMasks
    reloadFillTool()
  }, [fillMasks])
  const edgesShownOn = (pageId: string | null) =>
    !!pageId && (fillEdgePage?.pageId === pageId || reviewEdgesPageId === pageId)
  const edgeChipView = edgeChip ? (
    <EdgeIgnoreChip
      chip={edgeChip}
      onSimilar={(scope) => void ignoreSimilar(scope)}
      onUndo={() =>
        void indexControls.undo().then((refusal) => {
          refuseOr(refusal)
          setEdgeChip(null)
        })
      }
      onClose={() => setEdgeChip(null)}
    />
  ) : null
  const regionStrip = () => {
    if (!regionReview.state.open || !activeId) return null
    const read = new Set(regionIndex?.regionPages ?? [])
    const unread = regionReview.state.pageIds.filter((pageId) => !read.has(pageId)).length
    const reading =
      indexData.job?.state === 'running' && unread
        ? `Reading ${Math.min(indexData.job.done + 1, indexData.job.total)} of ${indexData.job.total} page${indexData.job.total === 1 ? '' : 's'}…`
        : null
    const pages = new Set(regionReview.state.pageIds)
    const withoutRegion = regionIndexes.length
      ? regionChecks(regionIndexes, indexData.findings).filter(
          (check) => check.pageId && pages.has(check.pageId),
        ).length
      : 0
    return (
      <RegionReviewStrip
        state={regionReview.state}
        document={activeDocument}
        proposals={regionReviewProposals}
        reading={reading}
        unread={unread}
        withoutRegion={withoutRegion}
        onUpdate={regionReview.update}
        onDetect={() => detectRegions()}
        onAccept={acceptRegions}
        onReject={rejectRegionProposals}
        onCloseGaps={(gapsM) => {
          const pick = regionReview.state.pick
          if (pick) void fillPick(pick.pageId, pick.at, { ...pick, gapsM })
        }}
        onAcceptPick={acceptPick}
        onShow={(proposal) => {
          const outline = proposal.region.candidates[0]?.outline ?? []
          const at = outline.length
            ? {
                x: outline.reduce((sum, p) => sum + p.x, 0) / outline.length,
                y: outline.reduce((sum, p) => sum + p.y, 0) / outline.length,
              }
            : (proposal.region.dot ?? undefined)
          goToPage(proposal.pageId, at, at ? 'centre' : undefined)
        }}
        onClose={regionReview.close}
      />
    )
  }

  return {
    indexPagePoint,
    notAnEdgeRef,
    notAnEdgeAt,
    edgesShownOn,
    edgeChipView,
    regionStrip,
  }
}
