/**
 * Detail board tools: `add_clip`, `collect_references` (since `BA-7` a read of a clip's live
 * references with their states and a tree depth) and `place_reference` (by callout, replacing
 * `place_tray_entry`); `edit_clip_outline`.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, defineAgentTool, dryRunField } from '../../../agent/core/define'
import { inAgentCallScope } from '../../../agent/core/registry'
import type { AgentHostBase } from '../../../agent/core/types'
import { type BoardDocument } from '../../../board/document'
import { pageRegionWithoutTitleBlock } from '../../../board/geometry'
import {
  BOARD_ZOOM_MAX,
  BOARD_ZOOM_MIN,
  type BoardBox,
  type BoardClip,
  type BoardClipSource,
  type BoardItem,
  type BoardLoop,
  type BoardMask,
  type BoardRegion,
} from '../../../board/model'
import { withOutline } from '../../../board/outline'
import { placeBeside } from '../../board/board-clip'
import {
  clipDocumentIds,
  referenceConnectors,
  withReferenceConnectors,
} from '../../board/board-references'
import {
  arrangeReferencePlacements,
  placeReferences,
  type ReferencePlacement,
  referenceClipSize,
  referencePlacementOf,
} from '../../board/references-place'
import {
  BOARD_REFERENCES,
  type BoardReference,
  type ReferenceLevel,
  readElementOccurrences,
  readReferenceLevel,
  referenceKey,
  referenceName,
  scopeOf,
} from '../../board/references-read'
import { boardCollectElement } from '../../board/references-run'
import { referenceState } from '../../board/references-states'
import {
  addItems,
  clipOf,
  clipOutlineRefusal,
  editClipOutline,
  rowOfDrafts,
} from '../../board/edits'
import { drawingIndexStore } from '../../drawing-index/cache'
import { drawingIndexService } from '../../drawing-index/service-lending'
import { needsIndexOf } from '../index-needs'
import { findPdfPage } from '../../model/page-versions'
import { clipsOnSheets } from '../../board/clip-versions'
import { ptPoint, ptToMm } from '../define'
import { drawingPageInput, drawingSource, pageOf, viewNamed } from '../drawing-source'
import { targetDocumentIdOf } from '../target-index'
import {
  type Answer,
  BOARD_AGENT,
  type BoardToolDeps,
  boardIdFor,
  boxOut,
  clipBounds,
  defaultPageViews,
  defaultTitleBlocks,
  editBoard,
  masksOut,
  mmPoint,
  pageRotation,
  type Planned,
  pdfOf,
  readBoard,
  referenceReaderOf,
  referencesOf,
  regionOut,
  registerReadOf,
} from './io'
import { boardIdField, boardPoint, ptBox, regionOfInput } from './schemas'
import { newId } from '../ids'

// ── add_clip ─────────────────────────────────────────────────────────────────────────────────

export const addClip = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'add_clip',
    title: 'Add clip',
    description:
      "Adds a live clip of a PDF page to a board, as dropping a page or a Drawing index view does: one undo step. documentId is the PDF; pageId its page id, number or sheet number. Then one of: region (box or polygon, PDF points from the page's lower left), view (the view's detail number or title on that page: its box, saved with the detail and sheet so revisions find it again), or neither: the whole page without its title block. at places the region's center (board mm; default right of the board's content), zoom 1 is printed size, rotationDeg counterclockwise. Connectors from callouts in other clips that name this view or sheet, and from this clip's callouts to clips they name, are added in the same step (connect: false leaves them out).",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    // C1, AT2: `page` is the old name of `pageId` (for one release).
    aliases: { page: 'pageId' },
    input: z
      .strictObject({
        boardId: boardIdField,
        documentId: z.string().min(1).describe('The PDF (list_documents)'),
        pageId: drawingPageInput,
        region: z
          .strictObject({
            box: ptBox.optional(),
            polygon: z.array(ptPoint).min(3).max(10_000).optional(),
          })
          .optional()
          .describe('A box or a polygon on the page, PDF points'),
        view: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('A view on the page: its detail number (5) or a unique part of its title'),
        name: z.string().trim().min(1).max(500).optional().describe('Default the view or page'),
        at: boardPoint.optional(),
        zoom: z.number().min(BOARD_ZOOM_MIN).max(BOARD_ZOOM_MAX).optional(),
        rotationDeg: z.number().finite().optional(),
        connect: z.boolean().optional().describe('Add the automatic connectors (default true)'),
        dryRun: dryRunField,
      })
      .refine((input) => !(input.region && input.view), 'Give region or view, not both.')
      .refine(
        (input) => !input.region || !!input.region.box !== !!input.region.polygon,
        'A region is a box or a polygon.',
      ),
    async run(host: AgentHostBase | null, input): Answer {
      const entry = (await deps.library.listLibrary()).find((item) => item.id === input.documentId)
      if (entry && entry.kind !== 'pdf')
        return agentRefusal(`"${entry.name}" is a ${entry.kind}; clips are cut from PDFs.`)
      if (entry && !inAgentCallScope(entry.cloud?.documentId, entry.id, host))
        return agentRefusal('This PDF is outside the documents this connection reaches.')
      const target = await deps.reader.target(null, input.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const page = await pageOf(drawingSource(target), input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const pdfPage = findPdfPage(target.document, page.id)!
      // The clip names the page's real document (a Sheets tab's page: its sheet file).
      const documentId = targetDocumentIdOf(target, page.id)
      let source: BoardClipSource
      let name = input.name
      if (input.region)
        source = {
          documentId,
          pageId: page.id,
          region: regionOfInput(input.region),
        }
      else if (input.view) {
        const read = await (deps.pageViews ?? defaultPageViews)(target, page.id)
        const view = read.views.length
          ? viewNamed(read.views, input.view.trim())
          : `No views are read on page ${page.label || page.number}. Clip a region instead.`
        if (typeof view === 'string') return agentRefusal(view)
        const { minX, minY, maxX, maxY } = view.boxMm
        const title = view.title?.trim()
        source = {
          documentId,
          pageId: page.id,
          region: {
            kind: 'box',
            box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
          },
          viewRef: {
            detail: view.number?.trim() ?? '',
            sheet: read.sheetNumber ?? page.label,
            ...(title && { title }),
          },
        }
        name ??= title ?? undefined
      } else {
        const blocks = await (deps.titleBlocks ?? defaultTitleBlocks)(target.document).catch(
          () => new Map<string, BoardBox>(),
        )
        source = {
          documentId,
          pageId: page.id,
          region: pageRegionWithoutTitleBlock(pdfPage, blocks.get(page.id) ?? null),
        }
      }
      name ??= pdfPage.label || undefined
      const id = newId()
      return editBoard(deps, host, input.boardId, 'Add clip', input.dryRun, async (board) => {
        // A revision page of the project's register: the clip follows the sheet.
        const [clip] = await clipsOnSheets(
          [
            clipOf(
              {
                source,
                ...(name ? { name } : {}),
                at: input.at ?? placeBeside(board, source),
                ...(input.zoom !== undefined && { zoom: input.zoom }),
                ...(input.rotationDeg !== undefined && { rotationDeg: input.rotationDeg }),
              },
              id,
            ),
          ],
          registerReadOf(deps),
        )
        const references = referencesOf(deps)
        try {
          const items =
            input.connect === false
              ? [clip]
              : await withReferenceConnectors(board, [clip], references)
          return {
            mutation: addItems(items),
            out: {
              clipId: clip.id,
              name: clip.name ?? null,
              pageId: page.id,
              region: regionOut(source.region),
              ...(source.viewRef && { view: source.viewRef }),
              placement: { ...mmPoint(clip.placement), zoom: clip.placement.zoom },
              boundsMm: boxOut(clipBounds(clip, pdfPage.rotation)),
              connectorsAdded: items.length - 1,
            },
          }
        } finally {
          references.dispose()
        }
      })
    },
  })

// ── collect_references ───────────────────────────────────────────────────────────────────────

const foldCallout = (text: string) => text.trim().replace(/\s+/g, '').toUpperCase()

/** A reference as the tools answer it, with where it stands. */
function referenceOut(board: BoardDocument, reference: BoardReference) {
  const state = referenceState(board.items, reference)
  return {
    callout: reference.callout.reference,
    ...(reference.callout.calloutId && { calloutId: reference.callout.calloutId }),
    ...(reference.near && { occurrence: true }),
    state:
      state.kind === 'placed'
        ? 'on-board'
        : state.kind === 'not-placed'
          ? 'not-placed'
          : 'unresolved',
    ...(state.kind === 'placed' && { clipId: state.clipId }),
    ...(reference.target
      ? {
          name: referenceName(reference),
          documentId: reference.target.documentId,
          pageId: reference.target.pageId,
          ...(reference.target.viewRef && { view: reference.target.viewRef }),
        }
      : { reason: reference.unresolved }),
  }
}

type ReferenceNodeOut = ReturnType<typeof referenceOut> & { references?: ReferenceNodeOut[] }

/**
 * The references of a level and, down to `depth`, the references inside each one's view (its
 * clip's when it is on the board): the tree the References panel shows (BA17).
 */
async function readReferenceTree(input: {
  board: BoardDocument
  reader: ReturnType<typeof referenceReaderOf>
  level: ReferenceLevel
  depth: number
  rootKey: string | null
  refusals: string[]
  budget: { left: number }
  /** PDFs a level needs indexed (C4: named in needsIndex, never indexed here). */
  unindexed: Set<string>
}): Promise<ReferenceNodeOut[]> {
  const { board, reader, depth, refusals, budget, unindexed } = input
  const out: ReferenceNodeOut[] = []
  const walk = async (
    references: readonly BoardReference[],
    level: number,
    path: ReadonlySet<string>,
    into: ReferenceNodeOut[],
  ) => {
    for (const reference of references) {
      if (budget.left-- <= 0) return
      const node: ReferenceNodeOut = referenceOut(board, reference)
      into.push(node)
      const target = reference.target
      if (!target || level >= depth) continue
      const key = referenceKey(target)
      if (path.has(key) && !reference.near) continue
      const state = referenceState(board.items, reference)
      const placed =
        state.kind === 'placed'
          ? board.items.find(
              (item): item is BoardClip => item.kind === 'clip' && item.id === state.clipId,
            )
          : undefined
      const scope = reference.near
        ? scopeOf(target, reference.near)
        : scopeOf(placed?.source ?? target)
      const read = await reader.run((reading) => readReferenceLevel({ scope, reading }), {
        index: false,
      })
      for (const id of read.level.unindexed) unindexed.add(id)
      for (const refusal of read.refusals) if (!refusals.includes(refusal)) refusals.push(refusal)
      if (!read.level.references.length) continue
      node.references = []
      const next = new Set(path)
      next.add(key)
      await walk(read.level.references, level + 1, next, node.references)
    }
  }
  await walk(input.level.references, 1, new Set(input.rootKey ? [input.rootKey] : []), out)
  return out
}

const countsOf = (nodes: readonly ReferenceNodeOut[]) => ({
  onBoard: nodes.filter((node) => node.state === 'on-board').length,
  notPlaced: nodes.filter((node) => node.state === 'not-placed').length,
  unresolved: nodes.filter((node) => node.state === 'unresolved').length,
})

/** References a read lists at most (the tree's nodes). */
const MAX_READ_REFERENCES = 500

export const collectTool = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'collect_references',
    title: 'Read a clip’s references',
    description: `Reads one clip's references, as the board's References panel shows them; nothing is saved or changed on the board. The section and detail callouts inside the clip's region are resolved to their views on the target sheets (across the project's PDFs, as Batch Link resolves them). Each reference has a state: on-board (a clip shows that view: its clipId), not-placed (place it with place_reference, or all of them with arrange { clipId }) or unresolved (with the reason). depth (1 to ${BOARD_REFERENCES.maxDepth}; default 2) also reads, under each reference, the references inside its view (its clip's when it is on the board). PDFs whose pages are not indexed are not indexed here: needsIndex names them (analyze_document { documentId, passes }, then read again); their references are missing until then. On an Element board, occurrences lists the element's other occurrences with the callouts near each.`,
    documentKind: 'any',
    requiresDocument: false,
    effect: 'read',
    input: z.strictObject({
      boardId: boardIdField,
      clipId: z.string().min(1).describe('A clip of the board (get_board)'),
      depth: z.number().int().min(1).max(BOARD_REFERENCES.maxDepth).optional(),
    }),
    async run(host: AgentHostBase | null, input): Answer {
      const id = await boardIdFor(deps, host, input.boardId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const board = await readBoard(deps, id).catch(() => null)
      if (!board) return agentRefusal('The board cannot be read.')
      const clip = board.items.find(
        (item): item is BoardClip => item.kind === 'clip' && item.id === input.clipId,
      )
      if (!clip) return agentRefusal(`There is no clip "${input.clipId}" on this board.`)
      const reader = referenceReaderOf(deps)
      // C4: PDFs not indexed are named (needsIndex), never indexed or waited on here.
      const read = await reader.run(
        (reading) => readReferenceLevel({ scope: scopeOf(clip.source), reading }),
        { index: false },
      )
      const unindexed = new Set(read.level.unindexed)
      const refusals = [...read.refusals]
      const budget = { left: MAX_READ_REFERENCES }
      const depth = input.depth ?? 2
      const references = await readReferenceTree({
        board,
        reader,
        level: read.level,
        depth,
        rootKey: referenceKey(clip.source),
        refusals,
        budget,
        unindexed,
      })
      // An Element board (DB15): the element's occurrences and the callouts near them.
      const element = await boardCollectElement(board, clip, {
        library: deps.library,
        readDocument: (documentId) => pdfOf(deps, documentId),
        store: (deps.indexStore ?? drawingIndexStore)(),
        readRegister: registerReadOf(deps),
      })
      let occurrences: ReferenceNodeOut[] | null = null
      if (element) {
        const occurrenceRead = await reader.run(
          (reading) => readElementOccurrences({ element, root: clip, reading }),
          { index: false },
        )
        for (const id of occurrenceRead.level.unindexed) unindexed.add(id)
        occurrences = await readReferenceTree({
          board,
          reader,
          level: occurrenceRead.level,
          depth,
          rootKey: null,
          refusals,
          budget,
          unindexed,
        })
      }
      const note =
        budget.left < 0
          ? `Cut at ${MAX_READ_REFERENCES} references; read a smaller depth.`
          : !references.length
            ? refusals.length
              ? `No references found. ${refusals[0]}`
              : read.level.unindexed.length
                ? 'No references found: the drawing index has no callouts for this page.'
                : 'No references found inside this clip.'
            : null
      const needsIndex = needsIndexOf(
        drawingIndexService(),
        [...unindexed].map((documentId) => ({
          documentId,
          pageIds: null,
          passes: ['callouts', 'views'],
        })),
      )
      return agentOk({
        boardId: id,
        clipId: clip.id,
        counts: countsOf(references),
        ...(needsIndex && { needsIndex }),
        references,
        ...(occurrences && { occurrences }),
        ...(refusals.length && { indexRefusals: refusals }),
        ...(note && { note }),
      })
    },
  })

// ── place_reference ──────────────────────────────────────────────────────────────────────────

/** The placements with their automatic connectors, as the board's drop makes them. */
export async function referenceStep(
  deps: BoardToolDeps,
  board: BoardDocument,
  placements: readonly (ReferencePlacement | null)[],
): Promise<Planned> {
  const given = placements.filter((placement) => placement !== null)
  // A reference on a revision page of the project's register follows its sheet.
  const onSheets = await clipsOnSheets(
    given.map((placement) => placement.clip),
    registerReadOf(deps),
  )
  const placed = given.map((placement, i) => ({ ...placement, clip: onSheets[i] }))
  const clips = placed.map((placement) => placement.clip)
  const items: BoardItem[] = [
    ...board.items,
    ...clips,
    ...placed.flatMap((placement) => (placement.connector ? [placement.connector] : [])),
  ]
  const references = referencesOf(deps)
  try {
    const reading = await references.read(clipDocumentIds(items)).catch(() => null)
    const extra = reading
      ? referenceConnectors(
          items,
          clips.map((clip) => clip.id),
          reading,
        )
      : []
    return {
      mutation: placeReferences(placed, extra),
      out: {
        placed: placed.map((placement) => ({
          clipId: placement.clip.id,
          name: placement.clip.name ?? null,
          ...(placement.connector?.from.kind === 'callout' && {
            callout: placement.connector.from.reference,
          }),
          at: mmPoint(placement.clip.placement),
        })),
        connectorsAdded: placed.filter((placement) => placement.connector).length + extra.length,
      },
    }
  } finally {
    references.dispose()
  }
}

/** A clip's own references, read as the panel reads them (PDFs indexed when not current). */
export async function clipReferences(deps: BoardToolDeps, clip: BoardClip) {
  return referenceReaderOf(deps).run((reading) =>
    readReferenceLevel({ scope: scopeOf(clip.source), reading }),
  )
}

export const placeReference = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'place_reference',
    title: 'Place reference',
    description:
      "Places references of a clip (collect_references) on the board, as the References panel's Place does: each named by its callout in the clip (the callout's text, such as 5/A-501, or its calloutId) becomes a clip of the view it names, with the connector from that callout plus the automatic connectors the new clips make, in one undo step. Without at, each is placed beside the clip on the side its callout is nearest, clear of every other clip (as Arrange references); with at, the clips are laid in a row centered there (board mm). References on the board already and unresolved ones are refused.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    input: z.strictObject({
      boardId: boardIdField,
      clipId: z.string().min(1).describe('The clip whose callouts name them (get_board)'),
      callouts: z
        .array(z.string().min(1).max(200))
        .min(1)
        .max(BOARD_AGENT.maxPerCall)
        .describe('Callouts in the clip: their text (5/A-501) or calloutId'),
      at: boardPoint.optional(),
      dryRun: dryRunField,
    }),
    async run(host: AgentHostBase | null, input): Answer {
      return editBoard(
        deps,
        host,
        input.boardId,
        input.callouts.length === 1
          ? 'Place reference'
          : `Place ${input.callouts.length} references`,
        input.dryRun,
        async (board) => {
          const clip = board.items.find(
            (item): item is BoardClip => item.kind === 'clip' && item.id === input.clipId,
          )
          if (!clip) return { refusal: `There is no clip "${input.clipId}" on this board.` }
          const { level } = await clipReferences(deps, clip)
          const chosen: BoardReference[] = []
          for (const wanted of input.callouts) {
            const folded = foldCallout(wanted)
            const reference = level.references.find(
              (item) =>
                item.calloutIds.includes(wanted) || foldCallout(item.callout.reference) === folded,
            )
            if (!reference)
              return {
                refusal: `No callout "${wanted}" inside this clip names a view (collect_references lists them).`,
              }
            const state = referenceState(board.items, reference)
            if (state.kind === 'unresolved')
              return { refusal: `"${wanted}" is unresolved: ${state.reason}` }
            if (state.kind === 'placed')
              return { refusal: `"${wanted}" is on the board already (clip ${state.clipId}).` }
            if (!chosen.includes(reference)) chosen.push(reference)
          }
          const rotations = pageRotation(deps)
          await rotations.load([
            ...clipDocumentIds(board.items),
            ...chosen.map((reference) => reference.target!.documentId),
          ])
          const rotationOf = (documentId: string, pageId: string) =>
            rotations.of(documentId, pageId)
          if (!input.at)
            return referenceStep(
              deps,
              board,
              arrangeReferencePlacements(board, clip.id, chosen, rotationOf),
            )
          const sizes = chosen.map((reference) =>
            referenceClipSize(
              reference,
              rotationOf(reference.target!.documentId, reference.target!.pageId),
            ),
          )
          const rows = rowOfDrafts(
            chosen.map((reference) => ({ reference, at: input.at! })),
            sizes.map((size) => size.width),
          )
          return referenceStep(
            deps,
            board,
            rows.map((row) => referencePlacementOf(board, row.reference, clip.id, row.at)),
          )
        },
      )
    },
  })

// ── edit_clip_outline ────────────────────────────────────────────────────────────────────────

const ptVertex = z.strictObject({
  x: z.number().finite().describe('PDF points from the left edge'),
  y: z.number().finite().describe('PDF points from the bottom edge'),
  bulge: z
    .number()
    .finite()
    .refine((b) => b !== 0, 'A bulge is non-zero or absent.')
    .optional()
    .describe(
      'Makes the segment from this vertex to the next an arc: tan(sweep / 4), positive counterclockwise (1: a half circle). The last vertex holds the closing segment.',
    ),
})
const ptLoops = z
  .array(z.array(ptVertex).min(2).max(10_000))
  .min(1)
  .max(1_000)
  .describe(
    'Closed loops (not repeating the first point), combined even-odd: a loop inside another is a hole, a loop inside a hole an island',
  )
const maskOutline = z.strictObject({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A color is #rrggbb.'),
  widthMm: z.number().finite().min(0).max(50).describe('Board millimeters'),
  dash: z.enum(['solid', 'dashed', 'dotted', 'dash-dot']).optional().describe('Default solid'),
  opacity: z.number().finite().min(0).max(1).optional(),
})

const loopsOfInput = (loops: z.output<typeof ptLoops>): BoardLoop[] =>
  loops.map((loop) =>
    loop.map((v) => ({
      x: ptToMm(v.x),
      y: ptToMm(v.y),
      ...(v.bulge !== undefined && { bulge: v.bulge }),
    })),
  )

export const editClipOutlineTool = (deps: BoardToolDeps) =>
  defineAgentTool({
    name: 'edit_clip_outline',
    title: 'Edit clip outline',
    description:
      "Edits a clip's outline by hand, as Edit sketch on the board does: one undo step. loops replaces the region on the clip's page (PDF points from the unrotated page's lower left; several loops show several pieces of the page, a loop inside another is an open hole; a vertex's bulge makes an arc); masks replaces the clip's masks (white patches inside the outline, each with its loops and an optional outline style; [] removes them). Give loops, masks or both; what is not given stays. The page stays where it is on the board: only what is shown changes, and connectors stay on their points. Loops must be closed and simple, not crossing or touching each other; masks must lie inside the outline. The clip is then marked outlineEdited: Update to a newer page version keeps the outline and masks where they are on the page.",
    documentKind: 'any',
    requiresDocument: false,
    effect: 'edit',
    editsOpenDocument: false,
    input: z
      .strictObject({
        boardId: boardIdField,
        clipId: z.string().min(1).describe('A clip of the board (get_board)'),
        loops: ptLoops.optional(),
        masks: z
          .array(
            z.strictObject({
              id: z.string().min(1).max(200).optional().describe('Default a new id'),
              loops: ptLoops,
              outline: maskOutline.nullable().optional().describe('Absent or null: no outline'),
            }),
          )
          .max(1_000)
          .optional(),
        dryRun: dryRunField,
      })
      .refine((input) => input.loops || input.masks, 'Give loops, masks or both.'),
    async run(host: AgentHostBase | null, input): Answer {
      return editBoard(
        deps,
        host,
        input.boardId,
        'Edit clip outline',
        input.dryRun,
        async (board) => {
          const clip = board.items.find(
            (item): item is BoardClip => item.kind === 'clip' && item.id === input.clipId,
          )
          if (!clip) return { refusal: `No clip "${input.clipId}" on the board.` }
          const region: BoardRegion = input.loops
            ? { kind: 'loops', loops: loopsOfInput(input.loops) }
            : clip.source.region
          const masks: BoardMask[] = input.masks
            ? input.masks.map((mask) => ({
                id: mask.id ?? newId(),
                loops: loopsOfInput(mask.loops),
                ...(mask.outline && {
                  outline: {
                    color: mask.outline.color,
                    widthMm: mask.outline.widthMm,
                    dash: mask.outline.dash ?? 'solid',
                    ...(mask.outline.opacity !== undefined && { opacity: mask.outline.opacity }),
                  },
                }),
              }))
            : (clip.masks ?? [])
          const refusal = clipOutlineRefusal(board, clip.id, { region, masks })
          if (refusal)
            return {
              refusal: [refusal.message, ...refusal.issues.slice(1).map((i) => i.message)]
                .filter((m, i, all) => all.indexOf(m) === i)
                .join(' '),
            }
          const rotations = pageRotation(deps)
          await rotations.load([clip.source.documentId])
          const rotation = rotations.of(clip.source.documentId, clip.source.pageId)
          const after = withOutline(clip, { region, masks }, rotation)
          return {
            mutation: editClipOutline(clip.id, { region, masks }, rotation),
            out: {
              clipId: clip.id,
              region: regionOut(after.source.region),
              masks: masksOut(after.masks),
              outlineEdited: true,
              placement: { ...mmPoint(after.placement), zoom: after.placement.zoom },
              boundsMm: boxOut(clipBounds(after, rotation)),
            },
          }
        },
      )
    },
  })
