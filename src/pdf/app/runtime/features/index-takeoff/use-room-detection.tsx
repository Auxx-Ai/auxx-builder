/**
 * Takeoff › Detect rooms and walls…, at the root's place of `roomRun`: the run (the index's cheap
 * passes, then the rooms pass page by page), Accept, Reject, Merge and the review panel. Opening
 * the review closes the region review through the one-review rule (`showReview`).
 */
import { useRef } from 'react'
import { PDF_DETECT_ROOMS } from '../../../../../config/pdf-policy'
import type { Point2 } from '../../../../../geometry/vec2'
import { toast } from '../../../../../ui/components/sonner'
import type { DetectRoomsRequest } from '../../../../drawing-index/detect-rooms-dialog'
import { logRegionCorrections } from '../../../../drawing-index/region-pick'
import {
  applyRoomMerge,
  checkedRoomIds,
  mergeRoomProposals,
  openRoomProposals,
  type RoomPageResult,
  type RoomProposal,
  roomOutputInfo,
  roomProposalCentre,
  roomProposals,
  roomTextFormat,
  withPageProposals,
} from '../../../../drawing-index/room-review'
import { type RoomPageScale, RoomReviewPanel } from '../../../../drawing-index/room-review-panel'
import { splitRoomProposal } from '../../../../drawing-index/room-split-review'
import { planRoomTakeoff } from '../../../../drawing-index/room-takeoff'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import { joinedIndex, joinedStatus, viewDocumentIds } from '../../../../drawing-index/view-index'
import { pageDocumentOf } from '../../../../store/store-index'
import { markupAuthor } from '../../../app-helpers'
import type { ExclusiveReview } from './review-rule'
import type {
  GoToPage,
  IndexControls,
  PdfDocument,
  RoomReview,
  RunFor,
  SheetStores,
} from './root-types'
import type { useRegionReviewCommands } from './use-region-review'

export interface RoomDetectionInput {
  activeId: string | null
  activeDocument: PdfDocument | null
  sheetStores: SheetStores
  indexService: DrawingIndexService | null
  indexControls: IndexControls
  roomReview: RoomReview
  showReview: (opening: ExclusiveReview) => void
  facePageData: ReturnType<typeof useRegionReviewCommands>['facePageData']
  runFor: RunFor
  /** Declared later in the root: pass it as a getter. */
  readonly goToPage: GoToPage
  chooseScale: (pageId: string, point?: Point2) => void
  /** Fill area's `FA` (the panel's Missing room). */
  startFillArea: () => void
}

export function useRoomDetection(input: RoomDetectionInput) {
  const { activeId, activeDocument, sheetStores, indexService, indexControls, roomReview } = input
  const { showReview, facePageData, runFor, chooseScale } = input
  // `goToPage` is declared later in the root: read when called.
  const goToPage: GoToPage = (...args) => input.goToPage(...args)
  // Takeoff › Detect rooms and walls…: the drawing index's views of the pages first (its cheap
  // passes), then the rooms pass with its outputs in the `pdf.detect-rooms` worker job page by
  // page, the proposals growing in the review panel as pages finish. Accepting is one undo step of
  // the PDF; nothing is a markup before it.
  const roomRun = useRef<{ run: number; request: DetectRoomsRequest | null }>({
    run: 0,
    request: null,
  })
  // `keep` (Detect again): the user's merges, rejections and checks stay; each arriving page
  // replaces only its own proposals (`withPageProposals`), as during the first run.
  const runRoomDetection = async (
    request: DetectRoomsRequest,
    keep = false,
  ): Promise<string | null> => {
    const documentId = activeId
    // The view through its store (a project tab has no session record).
    const store = sheetStores.storeFor(documentId)
    const document = store?.viewOf() ?? null
    if (!documentId || !store || !document || !indexService) return 'Open a PDF first.'
    if (!request.pageIds.length) return 'Choose the pages to read.'
    const run = ++roomRun.current.run
    roomRun.current.request = request
    // One review at a time over the pages.
    showReview('room')
    roomReview.start(
      {
        documentId,
        pageIds: request.pageIds,
        outputs: request.outputs,
        targets: request.targets,
      },
      keep,
    )
    const live = () => roomRun.current.run === run
    void (async () => {
      const refused = await indexControls.analyze(documentId, {
        pageIds: request.pageIds,
        // Tables too: the rooms pass reads no rooms in them.
        passes: ['views', 'grids', 'tables'],
        firstPageId: request.pageIds[0],
      })
      // Only the asked pages' views, gridlines and tables (pass by pass, not the whole run: a run
      // started on open may still be indexing the rest of a large set). A pass that failed on a
      // page, or is not read in time, is gone without and said in the panel.
      const { waitForIndex, missingPassNote } = await import(
        '../../../../drawing-index/index-readiness'
      )
      const waited = await waitForIndex({
        pageIds: request.pageIds,
        passes: refused ? [] : ['views', 'grids', 'tables'],
        // The pages' own documents' indexes and runs (a project tab's sheet files).
        read: async () =>
          joinedIndex(
            documentId,
            document.name,
            await store.indexOf(request.pageIds.map((pageId) => ({ documentId, pageId }))),
          ),
        status: () =>
          joinedStatus(
            viewDocumentIds(store, document, request.pageIds).map((id) => indexService.status(id)),
          ),
        live,
        timeoutMs: PDF_DETECT_ROOMS.indexWaitMs,
        pollMs: PDF_DETECT_ROOMS.indexPollMs,
      })
      if (!waited || !live()) return
      const current = sheetStores.viewOf(documentId) ?? document
      const index = waited.index
      const [{ runDetectRooms }, { scaleOfText }] = await Promise.all([
        import('../../../../jobs/detect-rooms-client'),
        import('../../../../drawing/title-block'),
      ])
      const format = roomTextFormat(current, request.pageIds[0])
      const labelOf = (pageId: string) =>
        `Page ${current.pages.find((page) => page.id === pageId)?.label ?? request.pageIds.indexOf(pageId) + 1}`
      const notes: string[] = waited.missing.map((missing) =>
        missingPassNote(labelOf(missing.pageId), missing),
      )
      if (refused) notes.unshift(`The drawing index could not be read: ${refused}`)
      const scales: RoomPageScale[] = []
      const wantsOutputs = request.outputs.some((id) => id !== 'net' && id !== 'gross')
      for (const [i, pageId] of request.pageIds.entries()) {
        if (!live()) return
        roomReview.update({
          reading: { done: i, total: request.pageIds.length },
        })
        const label = `Page ${current.pages.find((page) => page.id === pageId)?.label ?? i + 1}`
        const sheet = index.sheets?.find((item) => item.pageId === pageId) ?? null
        const page = await facePageData(documentId, pageId).catch(() => null)
        // A page not read now leaves nothing of an earlier run's (Detect again).
        const arrive = (fresh: RoomProposal[]) => {
          if (live())
            roomReview.update((now) => withPageProposals(now, pageId, fresh, request.pageIds))
        }
        if (!page) {
          notes.push(`${label}: could not be read`)
          arrive([])
          continue
        }
        const output = await runDetectRooms({
          pageId,
          page,
          options: {
            gapRealMm: request.gapRealMm > 0 ? request.gapRealMm : null,
            maxDoorRealMm: request.maxDoorRealMm,
            measureTo: request.outputs.includes('gross') ? ['inside', 'centerline'] : ['inside'],
          },
          ...(wantsOutputs
            ? { outputs: { footprint: request.outputs.includes('footprint') } }
            : {}),
        }).catch((error: unknown) => ({
          unreadable: error instanceof Error ? error.message : 'The page could not be read.',
        }))
        if (!live()) return
        if ('unreadable' in output) {
          notes.push(`${label}: ${output.unreadable}`)
          arrive([])
          continue
        }
        const result: RoomPageResult = {
          pageId,
          rooms: output.rooms,
          outputs: output.outputs ?? null,
        }
        // An uncalibrated page: the drawing's scale (the index's) or none; detection calibrates nothing.
        if (!current.records.calibrations.some((item) => item.pageId === pageId)) {
          const read = (text: string | null | undefined) => !!text && !!scaleOfText(text)
          const written =
            sheet?.views?.find((view) => read(view.scale))?.scale ??
            (read(sheet?.scale) ? sheet!.scale : null)
          scales.push(
            written
              ? { pageId, label, kind: 'drawing', scale: written }
              : { pageId, label, kind: 'none' },
          )
        }
        for (const view of output.rooms.views)
          if (view.skipped)
            notes.push(`${label}${view.title ? `, ${view.title}` : ''}: ${view.skipped}`)
        // Only this page's proposals: merges, rejections and checks on the others stay.
        arrive(roomProposals([result], request.outputs, format))
        roomReview.update({ notes: [...notes], scales: [...scales] })
      }
      if (live()) roomReview.update({ reading: null, notes: [...notes] })
    })()
    return null
  }
  const acceptRooms = async (ids: readonly string[]): Promise<string | null> => {
    const documentId = roomReview.state.documentId
    if (!documentId || documentId !== activeId) return 'Open the PDF the rooms were read on.'
    const author = await markupAuthor()
    // Planned on the document as it is now: nothing awaits between the plan and the edit.
    const current = sheetStores.viewOf(documentId)
    if (!current) return 'The PDF was closed.'
    const state = roomReview.state
    const wanted = new Set(ids)
    const proposals = openRoomProposals(state.proposals, state.decisions, current).filter(
      (proposal) => wanted.has(proposal.id),
    )
    const plan = planRoomTakeoff(current, proposals, state.targets, {
      author,
      now: new Date().toISOString(),
      drawnScales: Object.fromEntries(
        state.scales.flatMap((item) => (item.scale ? [[item.pageId, item.scale]] : [])),
      ),
    })
    // Taken off before (the agent's take_off_rooms, or an earlier review): accepted already.
    const already = plan.report.already.map((item) => [item.proposalId, item.markupIds] as const)
    if (!plan.mutate && !already.length) return plan.report.skipped[0]?.reason ?? 'Nothing to add.'
    const refusal = plan.mutate ? runFor(documentId)(plan.mutate) : null
    if (refusal) return refusal
    const created = new Map([
      ...plan.report.created.map((item) => [item.proposalId, item.markupIds] as const),
      ...already,
    ])
    roomReview.update((now) => ({
      decisions: {
        ...now.decisions,
        ...Object.fromEntries([...created].map(([id, markupIds]) => [id, { accepted: markupIds }])),
      },
      // A condition made now is the output's from here on (the next accept adds to it).
      targets: {
        ...now.targets,
        ...Object.fromEntries(
          plan.report.conditions
            .filter((condition) => condition.created)
            .map((condition) => [condition.output, { conditionId: condition.id }]),
        ),
      },
      checked: now.checked ? new Set([...now.checked].filter((id) => !created.has(id))) : null,
    }))
    for (const note of plan.report.notes) toast.info(note)
    // A merged room taken off over an earlier takeoff of some of its rooms (one undo step).
    if (plan.report.replaced.length)
      toast.info(
        `Replaced ${plan.report.replaced.length} earlier takeoff${plan.report.replaced.length === 1 ? '' : 's'} of the merged rooms.`,
      )
    return plan.report.skipped.length
      ? `${plan.report.skipped.length} not added: ${plan.report.skipped[0].reason}`
      : null
  }
  const logRooms = (
    proposals: readonly RoomProposal[],
    kind: 'reject' | 'merge' | 'split',
    documentId: string,
  ) =>
    logRegionCorrections(
      proposals.map((proposal) => ({
        at: new Date().toISOString(),
        // The page's own document (a project tab's sheet file).
        documentId: pageDocumentOf(sheetStores.storeFor(documentId), proposal.pageId) ?? documentId,
        pageId: proposal.pageId,
        kind,
        text: `${roomOutputInfo(proposal.output).label}: ${proposal.text}`,
        detail: proposal.level,
      })),
    )
  const rejectRooms = (ids: readonly string[]) => {
    const documentId = roomReview.state.documentId
    if (!documentId) return
    const wanted = new Set(ids)
    logRooms(
      roomReview.state.proposals.filter((proposal) => wanted.has(proposal.id)),
      'reject',
      documentId,
    )
    roomReview.update((now) => ({
      decisions: {
        ...now.decisions,
        ...Object.fromEntries(ids.map((id) => [id, 'rejected'])),
      },
      selected: now.selected.filter((id) => !wanted.has(id)),
    }))
  }
  const mergeRooms = (ids: readonly string[]): string | null => {
    const state = roomReview.state
    const documentId = state.documentId
    if (!documentId) return null
    const open = openRoomProposals(state.proposals, state.decisions, activeDocument)
    const merge = mergeRoomProposals(
      open,
      ids,
      roomTextFormat(activeDocument, state.pageIds[0] ?? ''),
    )
    if ('refusal' in merge) return merge.refusal
    const replaced = new Set(merge.replaced)
    logRooms(
      state.proposals.filter((proposal) => replaced.has(proposal.id)),
      'merge',
      documentId,
    )
    roomReview.update((now) => ({
      proposals: applyRoomMerge(now.proposals, merge),
      selected: merge.merged.slice(0, 1).map((proposal) => proposal.id),
      checked: now.checked
        ? new Set([
            ...[...now.checked].filter((id) => !replaced.has(id)),
            ...merge.merged.map((proposal) => proposal.id),
          ])
        : null,
    }))
    return null
  }
  const splitRoom = (id: string): string | null => {
    const state = roomReview.state
    const documentId = state.documentId
    if (!documentId) return null
    const split = splitRoomProposal(
      state.proposals,
      id,
      roomTextFormat(activeDocument, state.pageIds[0] ?? ''),
    )
    if ('refusal' in split) return split.refusal
    const replaced = new Set(split.replaced)
    logRooms(
      state.proposals.filter((proposal) => replaced.has(proposal.id)),
      'split',
      documentId,
    )
    const open = openRoomProposals(state.proposals, state.decisions, activeDocument)
    const checked = checkedRoomIds(state.checked, open)
    roomReview.update({
      proposals: split.proposals,
      // Both parts are rooms the user made: added unless taken out.
      checked: new Set([...[...checked].filter((other) => !replaced.has(other)), ...split.parts]),
      selected: [],
    })
    return null
  }
  const roomStrip = () => {
    if (!roomReview.state.open || roomReview.state.documentId !== activeId) return null
    return (
      <RoomReviewPanel
        state={roomReview.state}
        document={activeDocument}
        format={roomTextFormat(activeDocument, roomReview.state.pageIds[0] ?? '')}
        onUpdate={roomReview.update}
        onAccept={acceptRooms}
        onReject={rejectRooms}
        onMerge={mergeRooms}
        onSplit={splitRoom}
        onPick={input.startFillArea}
        onShow={(proposal) => {
          const at = roomProposalCentre(proposal)
          goToPage(proposal.pageId, at ?? undefined, at ? 'centre' : undefined)
        }}
        onDetectAgain={() => {
          const request = roomRun.current.request
          if (request) void runRoomDetection(request, true)
        }}
        onCalibrate={(pageId) => {
          goToPage(pageId)
          chooseScale(pageId)
        }}
        onClose={() => {
          roomRun.current.run++
          roomReview.close()
        }}
      />
    )
  }

  return { runRoomDetection, roomStrip }
}
