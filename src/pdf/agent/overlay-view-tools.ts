/**
 * `overlay_view`: shows another plan view on a plan view of the PDF app through the grid fits, as
 * the scene toolbar's Overlay menu does: a preset (discipline, level below, level above, none; the
 * old names discipline-under and structural-under kept) on every plan of the open PDF, the sources
 * named on the one view named, or another revision of a project sheet (`revision { sheet, revision
 * }`: the revision overlay of `../overlay/revision-overlay.ts` on the sheet's current revision),
 * with the look (under or over, opacity, tint, flicker or swipe). Writes the app's overlay stores
 * (`../overlay/live-overlay-store.ts`, `revisionOverlayStore`; per app session, never saved: not
 * markups, never printed) and returns what the view shows: each source with its transform and its
 * fit's residual, or why none shows; for a revision, the revision overlaid and whether the register
 * aligns it. `effect: 'read'`: nothing of a document changes.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { revisionLabel } from '../../persistence/project-register'
import { sheetToSheetLinks } from '../../persistence/set-findings'
import { projectOfSheetsTab, projectSheetsDocumentId } from '../../shell/project-sheets-route'
import { readLevelList } from '../drawing-index/level-list'
import { levelNavigator } from '../drawing-index/level-navigator'
import { type FitTransform, readViewFits } from '../drawing-index/view-fits'
import {
  LIVE_OVERLAY,
  type LiveOverlayCompare,
  type LiveOverlayPreset,
  type LiveOverlaySettings,
  type LiveOverlayState,
  type LiveOverlayView,
  type OverlayKind,
  colorOverlayViews,
  isOverlayColorPair,
  liveOverlaySourceCount,
  liveOverlayViews,
  overlayColorsOf,
  placementOf,
} from '../overlay/live-overlay'
import { type LiveOverlayStore, liveOverlayStore } from '../overlay/live-overlay-store'
import { preference, setPreference } from '../../shell/preferences'
import {
  type RevisionOverlayStore,
  revisionButtonLabel,
  revisionOverlayOf,
  revisionOverlayStore,
  revisionTransformOnto,
} from '../overlay/revision-overlay'
import { projectRegister } from '../store/project-pages'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { round } from './define'
import { drawingPageInput } from './drawing-source'
import { drawingsFor } from './element-tools'
import { openDocumentId, setIdField, type SetToolDeps, setTool } from './set-tools'
import { fitNamed, fitsOnPage } from './view-fit-tools'

const PRESETS = [
  'discipline',
  'discipline-under',
  'structural-under',
  'level-below',
  'level-above',
  'none',
] as const
const PRESET_OF: Readonly<Record<(typeof PRESETS)[number], LiveOverlayPreset>> = {
  discipline: 'discipline',
  // The menu's name before OV1, kept.
  'discipline-under': 'discipline',
  // The name before LG19, kept: Discipline under with its default discipline.
  'structural-under': 'discipline',
  'level-below': 'level-below',
  'level-above': 'level-above',
  none: 'none',
}

const PT_PER_MM = 72 / 25.4

/** Page mm of one page to page mm of another as PDF points of both. */
const inPoints = (t: FitTransform): FitTransform => [
  t[0],
  t[1],
  t[2],
  t[3],
  t[4] * PT_PER_MM,
  t[5] * PT_PER_MM,
]

const viewOut = (view: LiveOverlayView) => ({
  documentId: view.documentId,
  pageId: view.pageId,
  sheet: view.sheetNumber,
  viewId: view.viewId,
  title: view.title,
  level: view.levelName,
  sources: view.sources.map((source) => ({
    documentId: source.documentId,
    pageId: source.pageId,
    sheet: source.sheetNumber,
    viewId: source.viewId,
    title: source.title,
    level: source.levelName,
    discipline: source.discipline,
    color: source.color,
    via: source.via,
    scale: Number(source.scale.toPrecision(6)),
    residualMm: source.residualMm === null ? null : round(source.residualMm, 1),
    quality: source.quality,
    fit: source.fit,
    // PDF points of the source page to PDF points of the target page.
    transform: inPoints(source.transform).map((value) => Number(value.toPrecision(10))),
  })),
  ...(view.note && { note: view.note }),
  ...(view.skipped && { skipped: view.skipped }),
})

/** The look in the answer: placement aside, the opacity and colors in force. */
const lookOut = (state: LiveOverlayState, kind: OverlayKind) => {
  const colors = overlayColorsOf(state.settings, {
    kind,
    sources: kind === 'live' ? liveOverlaySourceCount(state) : 1,
    pair: preference('pdfMarkup.overlayColors', 'pdf'),
  })
  return { opacity: colors.opacity, colors: colors.choice }
}

const sourceInput = z.strictObject({
  documentId: z.string().min(1).optional().describe('The source’s PDF; default the target’s.'),
  page: drawingPageInput,
  view: z
    .string()
    .min(1)
    .optional()
    .describe('A plan view on that page (list_views: id, detail number or title).'),
})

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** `overlay_view` over `deps`, writing `store` and `revisions` (the app's by default). */
export function createOverlayViewTools(
  deps: SetToolDeps,
  store?: () => LiveOverlayStore,
  revisions?: () => RevisionOverlayStore,
) {
  const overlays = store ?? liveOverlayStore
  const revisionOverlays = revisions ?? revisionOverlayStore
  return [
    setTool({
      name: 'overlay_view',
      title: 'Overlay view',
      description:
        "Shows another plan view on a plan view of the PDF app, drawn from its page through the grid fits (LG-5: get_view_fit; a saved sheet-to-sheet link first), clipped to the view's box, tinted, at an opacity, under (over the page's image, under its markups) or over the drawing. Never printed, not a markup, not saved: the user's Overlay menu in the scene toolbar shows and changes the same overlay. preset: discipline (the plan of discipline at the view's level; default structural, and on a structural plan architectural; discipline-under and structural-under are the same), level-below, level-above (the same discipline's next different plan below or above: levels with no plan and the levels a typical floor covers are passed over, and those passed over for want of a plan are reported as skipped; the finest that covers the view in its aspect) or none (off); it applies to every plan view of the open PDF. sources: named views (page and view) on the one view named by pageId and view instead of a preset. revision: on a project's Sheets tab, another revision of a sheet (sheet number; revision as \"Rev 2\", \"2\", \"#1\" or its issue's name) overlaid on the sheet's current revision through the register's alignments (lower-left corners together where none is stored), instead of a preset; preset none ends it. Returns each overlaid view with its sources: the transform (PDF points of the source page to PDF points of the target page), scale, residualMm (real mm; null: not checked) and quality (poor over 25 mm), or a note why nothing shows (no level below, unaligned: fit_view).",
      effect: 'read',
      input: z.strictObject({
        setId: setIdField,
        documentId: z.string().min(1).optional().describe('The target view’s PDF.'),
        pageId: drawingPageInput.optional().describe('The target page (with sources).'),
        view: z
          .string()
          .min(1)
          .optional()
          .describe('The target plan view on the page; default its one plan.'),
        sources: z.array(sourceInput).min(1).max(LIVE_OVERLAY.maxSources).optional(),
        preset: z.enum(PRESETS).optional(),
        revision: z
          .strictObject({
            sheet: z.string().min(1).describe('The sheet number (A-201).'),
            revision: z
              .string()
              .min(1)
              .describe('The revision overlaid: "Rev 2", "2", "#1" or its issue’s name.'),
          })
          .optional(),
        discipline: z
          .string()
          .min(1)
          .optional()
          .describe(
            'With preset discipline: the discipline drawn (architectural, structural, mechanical, …).',
          ),
        placement: z.enum(['under', 'over']).optional(),
        opacity: z.number().min(0.05).max(1).optional(),
        colors: z
          .enum(['red-green', 'magenta-green', 'red-cyan', 'black-color', 'own'])
          .optional()
          .describe(
            'The Overlay menu’s Colors: a pair (Two colors: the sheet shown green or cyan, the other red or magenta, multiplied so a line on both reads black; the default for a revision), black-color (the sheet shown as drawn, the other in color; the default otherwise) or own (the other sheet in its own colors). A pair is also kept as the user’s preferred pair.',
          ),
        compare: z.enum(['steady', 'flicker', 'swipe']).optional(),
        swipe: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('With compare swipe: the share of the view box from its left.'),
      }),
      async run(host, input) {
        if ([input.sources, input.preset, input.revision].filter(Boolean).length > 1)
          return agentRefusal('Give one of sources, a preset or a revision.')
        if (
          input.discipline &&
          input.preset !== 'discipline' &&
          input.preset !== 'discipline-under'
        )
          return agentRefusal('discipline goes with preset discipline.')
        // A pair is the user's preferred pair too.
        if (input.colors && isOverlayColorPair(input.colors))
          setPreference('pdfMarkup.overlayColors', input.colors, 'pdf')
        if (!input.sources && !input.preset && !input.revision)
          return agentRefusal('Give a preset (none turns the overlay off), sources or a revision.')
        if (input.sources && input.pageId === undefined)
          return agentRefusal('With sources, name the target page (and view).')
        const drawings = await drawingsFor(deps, host, input)
        if ('refusal' in drawings) return agentRefusal(drawings.refusal)
        const set = drawings.set
        if (input.revision) {
          // Revision ▸ (OV3): the revision overlay on the sheet's current revision.
          if (!set?.sheets?.length)
            return agentRefusal('A revision overlay needs a project’s sheets: name its setId.')
          const register = projectRegister(set)
          const sheet = set.sheets.find((each) => sameName(each.number, input.revision!.sheet))
          if (!sheet) return agentRefusal(`No sheet ${input.revision.sheet} in the project.`)
          const wanted = input.revision.revision
          const index = sheet.revisions.findIndex((revision, i) => {
            const label = revisionLabel(sheet, i)
            const issue = register.issue(revision.issueId)?.name
            return [label, revisionButtonLabel(label), revision.revision, issue].some(
              (name) => !!name && (sameName(name, wanted) || sameName(`Rev ${name}`, wanted)),
            )
          })
          if (index < 0)
            return agentRefusal(
              `${sheet.number} has no revision ${wanted}: ${sheet.revisions.map((_, i) => revisionLabel(sheet, i)).join(', ')}.`,
            )
          const shown = sheet.revisions[sheet.revisions.length - 1]
          const overlaid = sheet.revisions[index]
          if (overlaid === shown)
            return agentRefusal(`${revisionLabel(sheet, index)} is the revision shown.`)
          const open = openDocumentId(host)
          const tab =
            projectOfSheetsTab(open) === set.documentId
              ? open!
              : projectSheetsDocumentId(set.documentId)
          // One overlay at a time: the live overlay's preset off, the look kept or changed.
          overlays().set({
            preset: 'none',
            placement: null,
            ...(input.placement && { placement: input.placement }),
            ...(input.opacity !== undefined && { opacity: input.opacity }),
            ...(input.colors && { colors: input.colors }),
            ...(input.compare && { compare: input.compare as LiveOverlayCompare }),
            ...(input.swipe !== undefined && { swipe: input.swipe }),
          })
          revisionOverlays().set(
            revisionOverlayOf(tab, {
              sheetId: sheet.id,
              pageId: shown.pageId,
              overlaidPageId: overlaid.pageId,
            }),
          )
          const state = overlays().get()
          return agentOk({
            setId: set.documentId,
            revision: {
              sheet: sheet.number,
              overlaid: revisionLabel(sheet, index),
              on: revisionLabel(sheet, sheet.revisions.length - 1),
              aligned: !!revisionTransformOnto(sheet, overlaid.pageId, shown.pageId),
              tab,
            },
            placement: state.settings.placement ?? 'under',
            ...lookOut(state, 'revision'),
            compare: state.settings.compare,
            ...(open !== tab && { shownWhen: `The overlay shows when ${tab} is the open tab.` }),
          })
        }
        // A preset or sources end a revision overlay (one overlay at a time).
        revisionOverlays().set(null)
        const register = set?.sheets
        const fits = readViewFits(drawings.indexes, {
          findings: drawings.findings,
          grid: set?.grid,
          register,
        })
        const list = readLevelList(drawings.indexes, {
          findings: drawings.findings,
          register,
          members: set?.members,
          aspects: aspectListFor(drawingTagsStore().getSnapshot()),
          levels: set?.levels,
          rejectedLevels: set?.rejectedLevels,
          levelShifts: set?.levelShifts,
        })
        const look: Partial<LiveOverlaySettings> = {
          ...(input.placement && { placement: input.placement }),
          ...(input.opacity !== undefined && { opacity: input.opacity }),
          ...(input.colors && { colors: input.colors }),
          ...(input.compare && { compare: input.compare as LiveOverlayCompare }),
          ...(input.swipe !== undefined && { swipe: input.swipe }),
        }
        const inputs = { list, fits, links: sheetToSheetLinks(set?.sheetLinks) }
        // The open tab's pages, each on its real document (a sheet file on a project's sheets tab),
        // as the app's navigator names them; else the open PDF's id names them.
        const open = openDocumentId(host)
        const navigator = levelNavigator()
        const onScreen = navigator?.pageDocument
          ? (id: string, pageId: string) => navigator.pageDocument?.(pageId) === id
          : null
        let documentId: string | undefined
        if (input.sources) {
          const page = fitsOnPage(drawings, fits, host, input.documentId, input.pageId!)
          if (typeof page === 'string') return agentRefusal(page)
          const target = fitNamed(page.fits, input.view)
          if (typeof target === 'string') return agentRefusal(target)
          const sources = []
          for (const source of input.sources) {
            const at = fitsOnPage(
              drawings,
              fits,
              host,
              source.documentId ?? (typeof source.page === 'number' ? page.documentId : undefined),
              source.page,
            )
            if (typeof at === 'string') return agentRefusal(at)
            const fit = fitNamed(at.fits, source.view)
            if (typeof fit === 'string') return agentRefusal(fit)
            if (fit.documentId === target.documentId && fit.viewId === target.viewId)
              return agentRefusal('A view cannot be overlaid on itself.')
            sources.push({ documentId: fit.documentId, viewId: fit.viewId })
          }
          documentId = target.documentId
          overlays().choose(
            { target: { documentId: target.documentId, viewId: target.viewId }, sources },
            look,
          )
        } else {
          overlays().set({
            preset: PRESET_OF[input.preset!],
            placement: null,
            ...(PRESET_OF[input.preset!] === 'discipline' && {
              discipline: input.preset !== 'structural-under' ? (input.discipline ?? null) : null,
            }),
            ...look,
          })
          const named = input.documentId !== open || !onScreen ? input.documentId : undefined
          documentId =
            named ??
            (input.pageId !== undefined
              ? (() => {
                  const page = fitsOnPage(drawings, fits, host, undefined, input.pageId)
                  return typeof page === 'string' ? undefined : page.documentId
                })()
              : onScreen
                ? undefined
                : (open ?? drawings.indexes[0]?.documentId))
        }
        const state = overlays().get()
        const shown = documentId ?? onScreen
        const views = shown
          ? colorOverlayViews(
              liveOverlayViews(inputs, state, shown),
              overlayColorsOf(state.settings, {
                kind: 'live',
                sources: liveOverlaySourceCount(state),
                pair: preference('pdfMarkup.overlayColors', 'pdf'),
              }),
            )
          : []
        const here = (view: LiveOverlayView) =>
          onScreen ? onScreen(view.documentId, view.pageId) : view.documentId === open
        return agentOk({
          ...(set && { setId: set.documentId }),
          preset: state.custom ? 'sources' : input.preset,
          placement: placementOf(state),
          ...lookOut(state, 'live'),
          compare: state.settings.compare,
          views: views.map(viewOut),
          ...(documentId && documentId !== open && !views.some(here)
            ? { shownWhen: `The overlay shows when ${documentId} is the open PDF.` }
            : {}),
        })
      },
    }),
  ]
}
