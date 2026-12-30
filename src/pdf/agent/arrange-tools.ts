/**
 * Arranging and organising markups from an agent: draw order, Align and Distribute, Move, Rotate
 * and Copy (by an offset, onto other pages as Paste Special › Aligned to selected pages, or onto
 * other levels and disciplines through the grid fits as Aligned to levels; the level list and fits
 * lent by the PDF app), Group and Ungroup, Lock and Unlock. Each call is one undo step through the
 * app's own commands; locked markups refuse as they do for the user.
 */
import { z } from 'zod'
import { rotationAbout, translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  markupClipboard,
  markupsCentre,
  pasteMarkupsMutation,
  pastedMarkupsOnPage,
  placementScaleMutation,
  placementSources,
} from '../clipboard/clipboard'
import { pasteSpecialPlan } from '../clipboard/paste-special'
import type { PasteViewReport } from '../clipboard/paste-views'
import { levelPastePlan } from '../drawing-index/copy-takeoff-levels'
import { levelNavigator } from '../drawing-index/level-navigator'
import {
  alignMarkupsMutation,
  distributeMarkupsMutation,
  PDF_ALIGN_EDGES,
  PDF_DISTRIBUTE_AXES,
} from '../commands/align'
import { arrangeMarkupsMutation, PDF_ARRANGE_COMMANDS } from '../commands/arrange'
import { groupMarkupsMutation, ungroupMarkupsMutation } from '../commands/groups'
import {
  copyMarkupsMutation,
  markupsById,
  type PdfMarkupGeometryEdit,
  refuse,
  setMarkupGeometriesMutation,
  transformMarkupsMutation,
  updateMarkupsMutation,
} from '../commands/markups'
import { moveMarkupsToPageMutation, PDF_MOVE_TO_PAGE_PLACES } from '../commands/move-to-page'
import { MARKUP_KIND_NAMES } from '../list/columns'
import type { PdfDocument } from '../model/document'
import { PDF_BOX_MARKUP_KINDS, type PdfMarkupBox } from '../model/markup'
import { definePdfEditTool, type PdfEditTool, pointToMm, ptPoint, ptToMm } from './define'
import {
  editIdsInput,
  markupBoxOf,
  pageRef,
  pageRefs,
  resolvePage,
  resolvePages,
} from './tool-helpers'
import { markupSummaries, missingMarkup } from './format-tools'

const ids = editIdsInput

/** The step's name: `one`, or `many` with `#` the count. */
const steps = (count: number, one: string, many: string) =>
  count === 1 ? one : many.replace('#', String(count))

/** A plan over existing markups `wanted`, reporting their summaries. */
function markupsPlan(
  document: PdfDocument,
  wanted: readonly string[],
  label: string,
  mutate: HistoryMutation<PdfDocument>,
) {
  const missing = missingMarkup(document, wanted)
  if (missing) return missing
  return {
    label,
    mutate,
    result: (after: PdfDocument) => ({ markups: markupSummaries(after, wanted) }),
  }
}

// ── Draw order, Align, Distribute ──────────────────────────────────────────────────────────────

const arrangeMarkups = definePdfEditTool({
  name: 'arrange_markups',
  title: 'Arrange markups',
  description:
    'Changes the draw order on the page: front (Bring to Front), forward (past the next overlapping markup), backward, back (Send to Back). A group moves as one; locked markups stay. Refused when nothing would move, with the reason.',
  input: z.strictObject({
    ids,
    command: z.enum(['front', 'forward', 'backward', 'back'] satisfies typeof PDF_ARRANGE_COMMANDS),
  }),
  plan: (host, input) =>
    markupsPlan(
      host.document(),
      input.ids,
      'Arrange',
      arrangeMarkupsMutation(input.ids, input.command),
    ),
})

const alignMarkups = definePdfEditTool({
  name: 'align_markups',
  title: 'Align markups',
  description:
    'Aligns markups (a group as one) on an edge or center of their joint bounds, per page: left, center, right (x) or top, middle, bottom (y). Needs two or more on a page; locked markups refuse.',
  input: z.strictObject({ ids, edge: z.enum(PDF_ALIGN_EDGES) }),
  plan: (host, input) =>
    markupsPlan(
      host.document(),
      input.ids,
      `Align ${input.edge}`,
      alignMarkupsMutation(input.ids, input.edge),
    ),
})

const distributeMarkups = definePdfEditTool({
  name: 'distribute_markups',
  title: 'Distribute markups',
  description:
    'Spaces markups (a group as one) evenly along an axis, per page: the first and last stay, the gaps between neighbors become equal. horizontal (x) or vertical (y). Needs three or more on a page; locked markups refuse.',
  input: z.strictObject({ ids, axis: z.enum(PDF_DISTRIBUTE_AXES) }),
  plan: (host, input) =>
    markupsPlan(
      host.document(),
      input.ids,
      `Distribute ${input.axis}`,
      distributeMarkupsMutation(input.ids, input.axis),
    ),
})

// ── Move, Rotate, Copy ─────────────────────────────────────────────────────────────────────────

const offsetInput = ptPoint.describe('Offset in PDF points (x right, y up)')

const moveMarkups = definePdfEditTool({
  name: 'move_markups',
  title: 'Move markups',
  description:
    'Moves markups by an offset in PDF points (x right, y up), as Move; or, with toPageId (a page id, number or sheet number), to another page of this PDF as one step: the same ids (groups, replies and links follow), a markup in a group with its whole group, at: "same" (default) at the same place from the lower-left corner, moved onto the page when it would lie off it, "fit" also scaled down to fit a smaller page. Refused for locked markups, a move that takes a markup off its page, and a calibrated measurement whose scale would change (copy it instead).',
  input: z.strictObject({
    ids,
    by: offsetInput.optional(),
    toPageId: pageRef.optional().describe('The page to move them to (PIA-2)'),
    at: z
      .enum(PDF_MOVE_TO_PAGE_PLACES)
      .optional()
      .describe('With toPageId: same (default) keeps the place; fit scales down to a smaller page'),
  }),
  plan(host, input) {
    const document = host.document()
    if ((input.by === undefined) === (input.toPageId === undefined))
      return 'Give either by (an offset) or toPageId (another page).'
    if (input.at !== undefined && input.toPageId === undefined) return 'at goes with toPageId.'
    if (input.by)
      return markupsPlan(
        document,
        input.ids,
        steps(input.ids.length, 'Move markup', 'Move # markups'),
        transformMarkupsMutation(input.ids, translation(pointToMm(input.by))),
      )
    const missing = missingMarkup(document, input.ids)
    if (missing) return missing
    const pageId = resolvePage(document, input.toPageId!)
    if (typeof pageId !== 'string') return pageId.refusal
    let moved: string[] = []
    return {
      label: 'Move to page',
      mutate: moveMarkupsToPageMutation(input.ids, pageId, input.at ?? 'same', {
        onMoved: (list) => (moved = list),
      }),
      result: (after) => ({ ids: moved, pageId, markups: markupSummaries(after, moved) }),
    }
  },
})

// ── set_markup_geometry ────────────────────────────────────────────────────────────────

/** A box in PDF points from its lower-left corner; its turn is the markup's unless given. */
const geometryBox = z.strictObject({
  x: z.number().finite().describe('Lower-left corner, PDF points'),
  y: z.number().finite().describe('Lower-left corner, PDF points'),
  width: z.number().positive().describe('PDF points'),
  height: z.number().positive().describe('PDF points'),
})

/** Kinds that keep their aspect by default when one side is given (pictures). */
const ASPECT_KINDS: ReadonlySet<string> = new Set(['image', 'stamp'])

const setMarkupGeometry = definePdfEditTool({
  name: 'set_markup_geometry',
  title: 'Set markup size and place',
  description:
    'Sets the box of box markups (images, stamps, text boxes, callouts, rectangles, ellipses and clouds) as their grips do, as one undo step "Set size": box (x, y of the lower-left corner, width, height, PDF points) places it; widthPt and/or heightPt resize each about its own center, keeping its aspect when one side is given (keepAspect, default true for images and stamps, false for the others); center moves it; rotation sets its turn (degrees, counterclockwise, absolute). A cropped image keeps its crop. Other kinds (lines, polylines, measurements) and locked markups are refused by name. Returns the markups.',
  input: z.strictObject({
    ids,
    box: geometryBox.optional(),
    widthPt: z.number().positive().optional(),
    heightPt: z.number().positive().optional(),
    center: ptPoint.optional().describe('The new center, PDF points'),
    rotation: z.number().finite().optional().describe('Degrees counterclockwise, absolute'),
    keepAspect: z.boolean().optional(),
  }),
  plan(host, input) {
    const document = host.document()
    const missing = missingMarkup(document, input.ids)
    if (missing) return missing
    if (
      !input.box &&
      input.widthPt === undefined &&
      input.heightPt === undefined &&
      !input.center &&
      input.rotation === undefined
    )
      return 'Give box, widthPt, heightPt, center or rotation.'
    if (input.box && (input.widthPt !== undefined || input.heightPt !== undefined || input.center))
      return 'Give box, or widthPt / heightPt / center, not both.'
    const markups = document.records.markups.filter((markup) => input.ids.includes(markup.id))
    const other = markups.find(
      (markup) => !(PDF_BOX_MARKUP_KINDS as readonly string[]).includes(markup.kind),
    )
    if (other)
      return `set_markup_geometry sets the box of box markups (images, stamps, text boxes, callouts, rectangles, ellipses, clouds); ${other.id} is a ${MARKUP_KIND_NAMES[other.kind].toLowerCase()}.`
    const locked = markups.find((markup) => markup.locked)
    if (locked) return `${locked.id} is locked: unlock it first.`
    const edits = markups.map((markup) => {
      const geometry = structuredClone(markup.geometry) as { box: PdfMarkupBox }
      const box = { ...geometry.box, center: { ...geometry.box.center } }
      if (input.box) {
        const placed = markupBoxOf({ ...input.box, rotation: box.rotationDeg })
        Object.assign(box, placed)
      }
      const keep = input.keepAspect ?? ASPECT_KINDS.has(markup.kind)
      if (input.widthPt !== undefined || input.heightPt !== undefined) {
        const aspect = box.heightMm / box.widthMm
        const widthMm = input.widthPt !== undefined ? ptToMm(input.widthPt) : undefined
        const heightMm = input.heightPt !== undefined ? ptToMm(input.heightPt) : undefined
        if (widthMm !== undefined && heightMm !== undefined) {
          box.widthMm = widthMm
          box.heightMm = heightMm
        } else if (widthMm !== undefined) {
          box.widthMm = widthMm
          if (keep) box.heightMm = widthMm * aspect
        } else if (heightMm !== undefined) {
          box.heightMm = heightMm
          if (keep) box.widthMm = heightMm / aspect
        }
      }
      if (input.center) box.center = pointToMm(input.center)
      if (input.rotation !== undefined) box.rotationDeg = ((input.rotation % 360) + 360) % 360
      return { id: markup.id, geometry: { ...geometry, box } as PdfMarkupGeometryEdit['geometry'] }
    })
    return markupsPlan(document, input.ids, 'Set size', setMarkupGeometriesMutation(edits))
  },
})

const rotateMarkups = definePdfEditTool({
  name: 'rotate_markups',
  title: 'Rotate markups',
  description:
    'Rotates markups by an angle in degrees (counterclockwise positive) about a point in PDF points, by default the center of their bounds, as Rotate. Notes and text highlights move without turning. Refused for locked markups and for a turn that takes a markup off its page.',
  input: z.strictObject({
    ids,
    angle: z.number().finite().describe('Degrees, counterclockwise positive'),
    about: ptPoint.optional().describe('The pivot; default the center of the markups’ bounds'),
  }),
  plan(host, input) {
    const document = host.document()
    const missing = missingMarkup(document, input.ids)
    if (missing) return missing
    const pivot = input.about
      ? pointToMm(input.about)
      : markupsCentre(document.records.markups.filter((m) => input.ids.includes(m.id)))
    return markupsPlan(
      document,
      input.ids,
      steps(input.ids.length, 'Rotate markup', 'Rotate # markups'),
      transformMarkupsMutation(input.ids, rotationAbout(pivot, (input.angle * Math.PI) / 180)),
    )
  },
})

/** A target view of a paste to levels as `copy_markups` reports it. */
const viewTargetOut = (report: PasteViewReport) => ({
  sheet: report.sheet,
  pageId: report.pageId,
  view: report.viewKey,
  level: report.levelName,
  fit: {
    source: report.source,
    quality: report.quality,
    residualMm: report.residualMm === null ? null : Math.round(report.residualMm),
  },
  scale: Number(report.scale.toFixed(4)),
  rotationDeg: Number(report.rotationDeg.toFixed(2)),
  pasted: report.pasted,
  alreadyThere: report.alreadyThere,
  outsideView: report.outsideView,
  ...(report.calibrated !== undefined ? { calibrated: report.calibrated } : {}),
})

const NO_LEVELS =
  "Copying to levels reads the project's levels in the PDF app: open the PDF in its project (project_levels lists the levels and views)."

const copyMarkups = definePdfEditTool({
  name: 'copy_markups',
  title: 'Copy markups',
  description:
    'Copies markups, as Copy: by an offset in PDF points on their own pages; or toPageIds (pages by id, number or sheet number) as Paste Special › Aligned to selected sheets (pages on a plain PDF): copies from one page placed on each target page through the saved page alignment, else lower-left corners together (the source page is left out); or, in a project, to other levels as Paste Special › Aligned to levels (pdf-paste-to-levels.md): toLevels ("above", "below": the nearest level with a view of the discipline; or level ids or names from project_levels), toDiscipline (another discipline\'s view at the same level, "architectural"), toViews (view keys from find_views, view ids or sheet numbers), the copies placed from the view they are on through the views\' fits to the project grid at the same grid spot, real size kept (keepRealSize: false keeps the paper size). A level\'s view is the one covering the copy (the finest). Unaligned views are left out; copies already there are skipped; text markups are left out; a target without a scale gets the copy\'s. Copies are unlocked; groups held whole are copied. Returns the new ids, and for levels each target with its fit (source, quality, residualMm), scale, rotationDeg, pasted, alreadyThere and outsideView, the notes and the refusals.',
  // C1: target pages are `toPageIds`; `toPages` stays for one release (AT2).
  aliases: { toPages: 'toPageIds' },
  input: z.strictObject({
    ids,
    by: offsetInput.optional(),
    toPageIds: pageRefs.optional(),
    toLevels: z
      .array(z.string().min(1))
      .min(1)
      .max(200)
      .optional()
      .describe('"above", "below", or level ids or names (project_levels).'),
    toDiscipline: z
      .string()
      .min(1)
      .optional()
      .describe('Another discipline at the same level ("architectural", "mechanical").'),
    toViews: z
      .array(z.string().min(1))
      .min(1)
      .max(500)
      .optional()
      .describe('Views by key (find_views), view id or sheet number.'),
    keepRealSize: z
      .boolean()
      .optional()
      .describe(
        'Levels only: false keeps the paper size across views of another scale; default true.',
      ),
  }),
  plan(host, input) {
    const document = host.document()
    const missing = missingMarkup(document, input.ids)
    if (missing) return missing
    const toLevels =
      input.toLevels !== undefined ||
      input.toDiscipline !== undefined ||
      input.toViews !== undefined
    const ways = [input.by !== undefined, input.toPageIds !== undefined, toLevels].filter(Boolean)
    if (ways.length !== 1)
      return 'Give either by (an offset), toPageIds, or toLevels / toDiscipline / toViews.'
    const toPages = input.toPageIds && resolvePages(document, input.toPageIds)
    if (toPages && !Array.isArray(toPages)) return toPages.refusal
    const navigator = levelNavigator()
    const nav = toLevels ? (navigator?.navigation?.() ?? null) : null
    if (toLevels && !nav) return NO_LEVELS
    let made: string[] = []
    let notes: string[] = []
    let views: PasteViewReport[] = []
    let refusals: string[] = []
    let message: string | null = null
    const mutate: HistoryMutation<PdfDocument> = input.by
      ? copyMarkupsMutation(input.ids, translation(pointToMm(input.by)), {
          onCopied: (copied) => (made = copied),
        })
      : (candidate, base) => {
          const clipboard = markupClipboard(candidate, markupsById(candidate, input.ids))
          if (!clipboard) refuse('No markup is selected.')
          const placements = (() => {
            if (!toLevels) {
              const planned = pasteSpecialPlan(candidate, clipboard, {
                mode: 'pages',
                pageIds: toPages ?? [],
              })
              if (!planned.ok) refuse(planned.error)
              notes = planned.plan.notes
              return planned.plan.placements
            }
            const planned = levelPastePlan(
              candidate,
              clipboard,
              {
                ...(input.toLevels ? { toLevels: input.toLevels } : {}),
                ...(input.toDiscipline ? { toDiscipline: input.toDiscipline } : {}),
                ...(input.toViews ? { toViews: input.toViews } : {}),
                ...(input.keepRealSize !== undefined ? { keepRealSize: input.keepRealSize } : {}),
              },
              {
                nav,
                ...(navigator?.pageDocument
                  ? { pageDocument: (pageId: string) => navigator.pageDocument?.(pageId) ?? null }
                  : {}),
              },
            )
            if (!planned.ok) refuse(planned.error)
            notes = planned.plan.notes
            views = planned.plan.views
            refusals = planned.plan.refusals
            message = planned.plan.message
            return planned.plan.placements
          })()
          made = []
          for (const placement of placements) {
            const copies = pastedMarkupsOnPage(candidate, clipboard, placement) ?? []
            if (!copies.length) continue
            placementScaleMutation(placement)?.(candidate, base)
            pasteMarkupsMutation(copies, {
              ...clipboard,
              markups: placementSources(clipboard, placement),
            })(candidate, base)
            made.push(...copies.map((copy) => copy.id))
          }
        }
    return {
      label: toLevels
        ? 'Copy to levels'
        : toPages
          ? 'Copy to pages'
          : steps(input.ids.length, 'Copy markup', 'Copy # markups'),
      mutate,
      result: (after) => ({
        ids: made,
        ...(message ? { message } : {}),
        ...(notes.length ? { notes } : {}),
        ...(toLevels ? { targets: views.map(viewTargetOut) } : {}),
        ...(refusals.length ? { refusals } : {}),
        markups: markupSummaries(after, made),
      }),
    }
  },
})

// ── Group, Ungroup, Lock, Unlock ───────────────────────────────────────────────────────────────

const groupMarkups = definePdfEditTool({
  name: 'group_markups',
  title: 'Group markups',
  description:
    'Groups markups of one page into a new group (name, default "Group"), as Group: two or more markups or whole groups, none locked. Returns the group id.',
  input: z.strictObject({ ids, name: z.string().max(200).optional() }),
  plan(host, input) {
    const missing = missingMarkup(host.document(), input.ids)
    if (missing) return missing
    let groupId: string | null = null
    return {
      label: 'Group markups',
      mutate: groupMarkupsMutation(input.ids, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        onGrouped: (id) => (groupId = id),
      }),
      result: (after) => ({ groupId, markups: markupSummaries(after, input.ids) }),
    }
  },
})

const ungroupMarkups = definePdfEditTool({
  name: 'ungroup_markups',
  title: 'Ungroup markups',
  description:
    'Dissolves the outermost groups the markups hold whole, one level, as Ungroup. Refused without a group or with a locked markup.',
  input: z.strictObject({ ids }),
  plan: (host, input) =>
    markupsPlan(host.document(), input.ids, 'Ungroup markups', ungroupMarkupsMutation(input.ids)),
})

const lockTool = (locked: boolean) =>
  definePdfEditTool({
    name: locked ? 'lock' : 'unlock',
    title: locked ? 'Lock' : 'Unlock',
    description: locked
      ? 'Locks markups, so every change but unlocking is refused (as Lock).'
      : 'Unlocks markups (as Unlock).',
    input: z.strictObject({ ids }),
    plan: (host, input) =>
      markupsPlan(
        host.document(),
        input.ids,
        locked ? 'Lock' : 'Unlock',
        updateMarkupsMutation(input.ids, { locked }),
      ),
  })

/** AG2-P2 edit tools, batchable. */
export const PDF_ARRANGE_TOOLS: readonly PdfEditTool[] = [
  arrangeMarkups,
  alignMarkups,
  distributeMarkups,
  moveMarkups,
  setMarkupGeometry,
  rotateMarkups,
  copyMarkups,
  groupMarkups,
  ungroupMarkups,
  lockTool(true),
  lockTool(false),
] as unknown as PdfEditTool[]
