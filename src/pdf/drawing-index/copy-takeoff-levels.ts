/**
 * Copy takeoff to levels: the levels and views a page's takeoff can be copied to, read as a paste
 * to levels reads them (`pasteSourceView`, `pasteViewTargets` of `../clipboard/paste-views`), and
 * the choices of the Copy takeoff dialog's **To** (Level above, Level below, Levels…) and of the
 * agent's `copy_takeoff` / `copy_markups` (`toLevels`, `toDiscipline`, `toViews`) resolved to
 * target views (`LevelView.key`s). Also whether a paste to levels offers Review (PL9). Light: no
 * drawing reader.
 */
import type { Point2 } from '../../geometry/vec2'
import type { Transform2D } from '../../editor/actions/transform'
import {
  PDF_MARKUP_CLIPBOARD_VERSION,
  type PdfMarkupClipboard,
  type PdfPastePlacement,
} from '../clipboard/clipboard'
import {
  type PasteViewReport,
  type PasteViewsContext,
  type PasteViewTargets,
  pasteSourceView,
  pasteToViewsPlan,
  pasteViewsMessage,
  pasteViewTargets,
} from '../clipboard/paste-views'
import { markupExtent } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { type CopyTakeoffRequest, copiedTakeoffMarkups } from './copy-takeoff-source'
import type { LevelNavigation } from './level-navigation'

/** Why a level choice resolves to no view. */
export const COPY_LEVEL_REASONS = Object.freeze({
  nothing: 'The page has no takeoff to copy (Linear, Area, Perimeter or Count measurements).',
  noLevel: (name: string) => `There is no level “${name}”. List them with project_levels.`,
  noView: (level: string) => `${level} has no view of this discipline.`,
  noDiscipline: (name: string) => `No ${name} view is at this level.`,
  unknownView: (name: string) => `There is no view “${name}” on the levels of this copy.`,
  nothingChosen: 'Choose the levels or views to copy to.',
})

/** The centre of the markups' extent, page mm. */
function centreOf(markups: readonly PdfMarkup[]): Point2 {
  const extents = markups.map(markupExtent)
  const minX = Math.min(...extents.map((e) => e.minX))
  const minY = Math.min(...extents.map((e) => e.minY))
  const maxX = Math.max(...extents.map((e) => e.maxX))
  const maxY = Math.max(...extents.map((e) => e.maxY))
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}

/**
 * A clipboard of `markups` (all on `pageId` of `document`) with its base point at their centre:
 * what a paste to levels places, so Copy takeoff reads its source view the same way.
 */
export function copyClipboardOf(
  document: Pick<PdfDocument, 'documentId'>,
  pageId: string,
  markups: readonly PdfMarkup[],
): PdfMarkupClipboard {
  return {
    version: PDF_MARKUP_CLIPBOARD_VERSION,
    documentId: document.documentId,
    pageId,
    basePoint: { pageId, point: centreOf(markups) },
    markups: [...markups],
  }
}

/**
 * The levels and views the takeoff of `request`'s page can be copied to (the source view from the
 * copied takeoff's centre; each level's covering view first and preselected, PL5), or the reason
 * there are none (outside a project, no plan view at a level, an unaligned source view).
 */
export function copyTakeoffLevelTargets(
  document: PdfDocument,
  nav: LevelNavigation | null,
  request: Pick<CopyTakeoffRequest, 'fromPageId' | 'conditionIds' | 'ids'>,
  context: { pageDocument?: (pageId: string) => string | null } = {},
): { ok: true; targets: PasteViewTargets } | { ok: false; reason: string } {
  const markups = copiedTakeoffMarkups(document, request)
  if (!markups.length) return { ok: false, reason: COPY_LEVEL_REASONS.nothing }
  const clipboard = copyClipboardOf(document, request.fromPageId, markups)
  const found = pasteSourceView(document, clipboard, {
    nav,
    ...(context.pageDocument ? { pageDocument: context.pageDocument } : {}),
  })
  if (!found.ok) return found
  return { ok: true, targets: pasteViewTargets(nav as LevelNavigation, found.source) }
}

/** The level choices of the agent's tools (`toLevels`, `toDiscipline`, `toViews`). */
export interface LevelTargetChoice {
  /** `above`, `below` (the nearest level with a view, LG-4's choice) or a level's id or name. */
  toLevels?: readonly string[]
  /** Another discipline's covering view at the source level ("architectural", "A"). */
  toDiscipline?: string
  /** Views by key (`documentId|view:…`), entry id (`view:…`) or sheet number. */
  toViews?: readonly string[]
}

const same = (a: string | null | undefined, b: string) =>
  !!a && a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The target views (`LevelView.key`s, each once) of `choice` among `targets`, with what could not
 * be resolved: each level's preselected view (`toLevels`), the discipline's (`toDiscipline`), and
 * views named outright (`toViews`, any view of a level row or discipline row).
 */
export function resolveLevelTargets(
  targets: PasteViewTargets,
  choice: LevelTargetChoice,
): { viewKeys: string[]; refusals: string[] } {
  const viewKeys: string[] = []
  const refusals: string[] = []
  const add = (key: string | null | undefined) => {
    if (key && !viewKeys.includes(key)) viewKeys.push(key)
  }
  for (const wanted of choice.toLevels ?? []) {
    if (wanted === 'above' || wanted === 'below') {
      const row = wanted === 'above' ? targets.above : targets.below
      if (row) add(row.preselected)
      else
        refusals.push(
          `No level ${wanted} ${targets.source.level.name} has a view of this discipline.`,
        )
      continue
    }
    const row = targets.levels.find(
      (each) =>
        each.level.id === wanted ||
        same(each.level.name, wanted) ||
        each.level.aliases.some((alias) => same(alias, wanted)),
    )
    if (!row) refusals.push(COPY_LEVEL_REASONS.noLevel(wanted))
    else if (!row.preselected) refusals.push(COPY_LEVEL_REASONS.noView(row.level.name))
    else add(row.preselected)
  }
  if (choice.toDiscipline) {
    const wanted = choice.toDiscipline
    const row = targets.disciplines.find(
      (each) =>
        same(each.discipline, wanted) ||
        same(each.label, wanted) ||
        same(each.label.slice(0, 1), wanted),
    )
    if (row) add(row.preselected)
    else refusals.push(COPY_LEVEL_REASONS.noDiscipline(wanted))
  }
  const views = [
    ...targets.levels.flatMap((row) => row.views),
    ...targets.disciplines.flatMap((row) => row.views),
  ]
  for (const wanted of choice.toViews ?? []) {
    const view = views.find(
      (each) =>
        each.view.key === wanted ||
        each.view.view.entryId === wanted ||
        same(each.view.sheetNumber, wanted) ||
        same(each.label, wanted),
    )
    if (view) add(view.view.key)
    else refusals.push(COPY_LEVEL_REASONS.unknownView(wanted))
  }
  return { viewKeys, refusals }
}

/**
 * Whether a paste to levels offers Review (PL9): takeoff in the clipboard pasted on two levels or
 * more (`PasteViewReport`s with something pasted).
 */
export function pasteReviewOffered(
  clipboard: Pick<PdfMarkupClipboard, 'markups'> | null,
  reports: readonly PasteViewReport[] | undefined,
): boolean {
  if (!clipboard || !reports?.length) return false
  if (!clipboard.markups.some((markup) => isTakeoffKind(markup.kind))) return false
  const levels = new Set(
    reports.filter((report) => report.pasted > 0).map((report) => report.levelId ?? report.viewKey),
  )
  return levels.size >= 2
}

/** The paper-size note of a paste to levels that keeps paper size (`keepRealSize: false`). */
export const KEPT_PAPER_SIZE_NOTE =
  'Pasted at paper size: on views of another scale the measurements read at that scale.'

/** `transform` with its scale taken out about `base` (it still lands `base` where it did). */
export function withoutScale(transform: Transform2D, base: Point2): Transform2D {
  const s = Math.hypot(transform.a, transform.b)
  if (!(s > 0) || Math.abs(s - 1) < 1e-9) return transform
  const a = transform.a / s
  const b = transform.b / s
  const c = transform.c / s
  const d = transform.d / s
  const x = transform.a * base.x + transform.c * base.y + transform.tx
  const y = transform.b * base.x + transform.d * base.y + transform.ty
  return { a, b, c, d, tx: x - (a * base.x + c * base.y), ty: y - (b * base.x + d * base.y) }
}

/** A paste to levels as the agent asks it (`copy_markups`): the placements and the report. */
export interface LevelPastePlan {
  placements: PdfPastePlacement[]
  views: PasteViewReport[]
  notes: string[]
  /** Choices that resolved to no view, and views left out (unaligned, not in this tab). */
  refusals: string[]
  message: string
}

/**
 * The clipboard pasted on the views `choice` names (`resolveLevelTargets`) through the grid fits
 * (`pasteToViewsPlan`): real size kept, or with `keepRealSize: false` the fit's scale taken out
 * about the base point (paper size; no page given a scale). An error when nothing can be pasted.
 * Pure.
 */
export function levelPastePlan(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  choice: LevelTargetChoice & { keepRealSize?: boolean },
  context: PasteViewsContext,
): { ok: true; plan: LevelPastePlan } | { ok: false; error: string } {
  const found = pasteSourceView(document, clipboard, context)
  if (!found.ok) return { ok: false, error: found.reason }
  const targets = pasteViewTargets(context.nav as LevelNavigation, found.source)
  const { viewKeys, refusals } = resolveLevelTargets(targets, choice)
  if (!viewKeys.length) return { ok: false, error: refusals[0] ?? COPY_LEVEL_REASONS.nothingChosen }
  const planned = pasteToViewsPlan(document, clipboard, found.source, viewKeys, context)
  if (!planned.ok) return { ok: false, error: planned.error }
  const paper = choice.keepRealSize === false
  const placements = planned.plan.placements.map((placement) => {
    if (!paper) return placement
    const { setPageScale: _dropped, ...rest } = placement
    return { ...rest, transform: withoutScale(placement.transform, found.source.basePoint) }
  })
  const notes = paper
    ? [
        ...planned.plan.notes.filter((note) => !/had no scale; it was given/.test(note)),
        KEPT_PAPER_SIZE_NOTE,
      ]
    : planned.plan.notes
  const views = paper
    ? planned.plan.targets.map(({ calibrated: _none, ...report }) => report)
    : planned.plan.targets
  return {
    ok: true,
    plan: {
      placements,
      views,
      notes,
      refusals: [...refusals, ...planned.plan.refusals.map((refusal) => refusal.reason)],
      message: pasteViewsMessage({ targets: views, notes, refusals: planned.plan.refusals }),
    },
  }
}
