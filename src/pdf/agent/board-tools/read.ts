/**
 * Detail board tools: `list_boards` and `get_board`.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool } from '../../../agent/core/define'
import { inAgentCallScope } from '../../../agent/core/registry'
import type { AgentHostBase } from '../../../agent/core/types'
import { type BoardClip } from '../../../board/model'
import type { ProjectDocument } from '../../../persistence/project-document'
import { projectMemberKind } from '../../../persistence/project-document'
import { clipDocumentIds } from '../../board/board-references'
import { annotationText } from '../../board/annotations'
import { markupItemBounds } from '../../board/markups'
import { stripEdgeLabels, stripTotalLabel } from '../../board/perimeter-strip'
import type { PdfDocument } from '../../model/document'
import { findPdfPage } from '../../model/page-versions'
import {
  anchorOut,
  type BoardToolDeps,
  boardIdFor,
  boxOut,
  clipBounds,
  counts,
  mmPoint,
  pdfOf,
  ptOf,
  readBoard,
  masksOut,
  regionOut,
  round,
  tabsOf,
} from './io'
import { boardIdField } from './schemas'

// ── list_boards ──────────────────────────────────────────────────────────────────────────────

export const listBoards = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'list_boards',
    title: 'List boards',
    description:
      'Lists the detail boards: zoomable boards of live clips cut from the PDFs (plans, sections, details) linked by connectors. Each with id, name, type (floor, pour, element, free), subject, counts of clips, connectors and annotations, folder, and whether a tab shows it (open, active). setId lists only the boards of that project (get_project lists its members); absent, every board of the library outside Trash. Read one with get_board.',
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({
      setId: z.string().min(1).optional().describe('Only the boards of this project'),
    }),
    async run(host: AgentHostBase | null, { setId }) {
      const entries = (await deps.library.listLibrary()).filter(
        (entry) =>
          entry.kind === 'board' &&
          !entry.trashed &&
          inAgentCallScope(entry.cloud?.documentId, entry.id, host),
      )
      let chosen = entries
      if (setId) {
        let set: ProjectDocument
        try {
          set = await deps.library.readProject(setId)
        } catch {
          return agentRefusal(`There is no set "${setId}" (list_documents { kind: "set" }).`)
        }
        const members = new Set(
          set.members
            .filter((member) => projectMemberKind(member) === 'board')
            .map((member) => member.documentId),
        )
        chosen = entries.filter((entry) => members.has(entry.id))
      }
      const tabs = tabsOf(deps)
      const active = tabs?.activeBoard?.() ?? null
      const boards = []
      for (const entry of chosen) {
        const board = await readBoard(deps, entry.id).catch(() => null)
        boards.push({
          boardId: entry.id,
          name: entry.name,
          ...(board && {
            type: board.type,
            ...(board.subject && { subject: board.subject }),
            counts: counts(board),
          }),
          modifiedAt: entry.modifiedAt,
          ...(entry.folderId && { folderId: entry.folderId }),
          open: !!tabs?.hasBoard?.(entry.id),
          ...(active === entry.id && { active: true }),
        })
      }
      return agentOk({ ...(setId && { setId }), boards })
    },
  })

// ── get_board ────────────────────────────────────────────────────────────────────────────────

export const getBoard = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'get_board',
    title: 'Get board',
    description:
      "A detail board in full: name, type, subject, settings (revisions, connector style) and every item. Clips: id, name, source PDF (documentId, name) and page (id, label), region on the page (PDF points from the page's lower left: box, polygon, or loops: even-odd, a loop inside another a hole, a vertex's bulge an arc as in edit_clip_outline), masks (white patches: id, loops, outline), outlineEdited, view reference (detail, sheet, title), placement (x, y board mm of the center of the region's bounds, rotationDeg counterclockwise, zoom 1 = printed size), boundsMm on the board, showMarkups, pinned, locked. Connectors: from (callout, point or edge on a clip's page, PDF points) and to (side or point), routing, label, automatic. Markups (PDF markups on the board page): markupKind (text-box, callout, rectangle, ellipse, cloud, line, arrow, polyline, polygon, pen), text, boundsMm, locked. Perimeter strips: the clip, the chain on its page (PDF points), closed, placement, height, each edge's length (real at the page's scale, else paper mm) and the total. A clip's references (the views its callouts name, on the board or not) are read live with collect_references.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({ boardId: boardIdField }),
    async run(host: AgentHostBase | null, { boardId }) {
      const id = await boardIdFor(deps, host, boardId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const board = await readBoard(deps, id).catch((error: unknown) =>
        error instanceof Error ? error.message : 'The board cannot be read.',
      )
      if (typeof board === 'string') return agentRefusal(board)
      const names = new Map((await deps.library.listLibrary()).map((e) => [e.id, e.name]))
      const pdfs = new Map<string, PdfDocument | null>()
      for (const documentId of clipDocumentIds(board.items))
        pdfs.set(documentId, await pdfOf(deps, documentId).catch(() => null))
      const pageOfClip = (clip: BoardClip) => {
        const document = pdfs.get(clip.source.documentId)
        return document ? findPdfPage(document, clip.source.pageId) : undefined
      }
      const items = board.items.map((item) => {
        if (item.kind === 'clip') {
          const page = pageOfClip(item)
          return {
            kind: 'clip',
            id: item.id,
            ...(item.name && { name: item.name }),
            documentId: item.source.documentId,
            documentName: names.get(item.source.documentId) ?? null,
            pageId: item.source.pageId,
            pageLabel: page?.label ?? null,
            ...(page ? {} : { missing: 'The page is not in the PDF (or the PDF is gone).' }),
            region: regionOut(item.source.region),
            ...(item.source.viewRef && { view: item.source.viewRef }),
            placement: {
              ...mmPoint(item.placement),
              rotationDeg: round(item.placement.rotationDeg),
              zoom: item.placement.zoom,
            },
            boundsMm: boxOut(clipBounds(item, page?.rotation ?? 0)),
            showMarkups: item.showMarkups,
            ...(item.version?.pinned && { pinned: true }),
            ...(item.locked && { locked: true }),
            ...(item.masks && { masks: masksOut(item.masks) }),
            ...(item.outlineEdited && { outlineEdited: true }),
          }
        }
        if (item.kind === 'connector')
          return {
            kind: 'connector',
            id: item.id,
            from: anchorOut(item.from),
            to: anchorOut(item.to),
            routing: item.routing,
            ...(item.label && { label: item.label }),
            ...(item.automatic && { automatic: true }),
          }
        if (item.kind === 'markup') {
          // A board markup (BA1): a PDF markup on the board's page.
          const text = annotationText(item)
          return {
            kind: 'markup',
            id: item.id,
            markupKind: item.markup.kind,
            ...(text && { text }),
            boundsMm: boxOut(markupItemBounds(item)),
            ...(item.markup.locked && { locked: true }),
          }
        }
        if (item.kind === 'strip') {
          const clip = board.items.find(
            (other): other is BoardClip => other.kind === 'clip' && other.id === item.clipId,
          )
          const document = clip ? (pdfs.get(clip.source.documentId) ?? null) : null
          const pageId = clip?.source.pageId ?? ''
          return {
            kind: 'strip',
            id: item.id,
            ...(item.name && { name: item.name }),
            clipId: item.clipId,
            chain: item.chain.map(ptOf),
            closed: item.closed,
            placement: { ...mmPoint(item.placement), zoom: item.placement.zoom },
            heightMm: item.heightMm,
            edges: stripEdgeLabels(item, document, pageId),
            total: stripTotalLabel(item, document, pageId),
          }
        }
        return { kind: 'frame', id: item.id, name: item.name }
      })
      return agentOk({
        boardId: board.documentId,
        name: board.name,
        type: board.type,
        ...(board.subject && { subject: board.subject }),
        settings: board.settings,
        counts: counts(board),
        items,
      })
    },
  })
