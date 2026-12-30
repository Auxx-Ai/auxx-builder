/**
 * A view's fit to the project grid: `get_view_fit` reports the project grid and each plan view's
 * fit as the drawing index derives it (`readViewFits`: on its grid crossings, else one crossing and
 * its scale, else unaligned; a saved fit over both); `fit_view` saves a view's fit from points the
 * agent names (a page point with the grid crossing or grid point it lies on), or the fit derived as
 * it stands, or clears a saved one. Saved as findings of the project (`fit`, and the grid it is
 * measured in, `grid`), the agent's until the user confirms them; one undo step on the project.
 * `documentKind: 'any'`, registered app-wide with the set tools.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { capList } from '../../agent/core/paging'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import type { Point2 } from '../../geometry/vec2'
import { reviseProjectDocument } from '../../persistence/project-document'
import type { ProjectDocument } from '../../persistence/project-document'
import type { DocumentIndex } from '../drawing-index/index-view'
import { gridPoint, parseGridSpot, type ProjectGrid } from '../drawing-index/project-grid'
import {
  type FitChange,
  type FitPick,
  fitFromPicks,
  fitToConfirm,
  fitTransformToPoints,
  readViewFits,
  type ViewFit,
  type ViewFitIndex,
  withoutSavedFit,
  withSavedFit,
} from '../drawing-index/view-fits'
import { round } from './define'
import { drawingPageInput } from './drawing-source'
import { drawingsFor, type Drawings } from './element-tools'
import { changeOut, openDocumentId, setIdField, type SetToolDeps, setTool } from './set-tools'

const PT_PER_MM = 72 / 25.4

/** Views listed by `get_view_fit` without a page at most. */
const MAX_FITS_LISTED = 300

const projectGridOut = (grid: ProjectGrid | null) =>
  grid && {
    source: grid.source,
    ...(grid.saved && { status: grid.saved.status }),
    origin: grid.origin,
    families: grid.families.map((family) => ({
      angleDeg: round(family.angleDeg, 3),
      names: family.lines.map((line) => line.name),
      offsetsMm: family.lines.map((line) => round(line.offsetMm, 0)),
      spacingsMm: family.spacings.map((spacing) => round(spacing.spacingMm, 0)),
    })),
    ...(grid.source === 'derived' && { builtFrom: grid.builtFrom.length }),
    ...(grid.unlisted.length && { unlisted: grid.unlisted }),
  }

const fitOut = (fit: ViewFit, detail: boolean) => ({
  documentId: fit.documentId,
  pageId: fit.pageId,
  sheet: fit.sheetNumber,
  view: fit.readerViewId,
  viewId: fit.viewId,
  title: fit.title,
  status: fit.status,
  method: fit.method,
  reason: fit.reason,
  crossings: fit.pairs.length,
  residualMm: fit.residualMm === null ? null : round(fit.residualMm, 1),
  worstMm: fit.worstMm === null ? null : round(fit.worstMm, 1),
  quality: fit.quality,
  ...(fit.scale !== null && { scale: Number(fit.scale.toPrecision(6)) }),
  ...(fit.expectedScale !== null && { viewScale: fit.expectedScale }),
  ...(fit.rotationDeg !== null && { rotationDeg: round(fit.rotationDeg, 3) }),
  ...(fit.transform && {
    // PDF points of the page (lower left) to project grid mm.
    transform: fitTransformToPoints(fit.transform).map((value) => Number(value.toPrecision(10))),
  }),
  saved: fit.finding
    ? {
        id: fit.finding.id,
        method: fit.finding.method,
        checked: !!fit.finding.confirmed,
        ...(fit.finding.entry.entryId !== fit.viewId && { fromRevision: fit.finding.entry.pageId }),
      }
    : null,
  ...(fit.previous && { previousSavedId: fit.previous.id }),
  ...(detail && {
    misses: fit.pairs.map((pair) => ({
      at: pair.at,
      missMm: pair.missMm === null ? null : round(pair.missMm, 1),
    })),
  }),
})

/**
 * The fits of the page `ref` names (its id, number from 1, or sheet number), or a refusal. On a
 * view of other files (`Drawings.view`, a project's Sheets tab) the view's id names every index and
 * a number is the view's page number.
 */
export function fitsOnPage(
  drawings: Drawings,
  fits: ViewFitIndex,
  host: AgentHostBase | null,
  documentId: string | undefined,
  ref: string | number,
): { fits: ViewFit[]; documentId: string; pageId: string } | string {
  const open = openDocumentId(host)
  const view = drawings.view
  const throughView = !!view && (documentId ?? open) === view.documentId
  const indexes: DocumentIndex[] =
    documentId && !throughView
      ? drawings.indexes.filter((index) => index.documentId === documentId)
      : drawings.indexes
  const found: { documentId: string; pageId: string }[] = []
  const byViewNumber =
    throughView && (typeof ref === 'number' || /^\d+$/.test(ref))
      ? view.document.pages[Number(ref) - 1]?.id
      : undefined
  for (const index of indexes)
    for (const sheet of index.sheets ?? []) {
      const byNumber = throughView
        ? sheet.pageId === byViewNumber
        : (typeof ref === 'number' || /^\d+$/.test(ref)) &&
          sheet.pageNumber === Number(ref) &&
          (documentId ?? open ?? (indexes.length === 1 ? index.documentId : null)) ===
            index.documentId
      const byName =
        typeof ref === 'string' &&
        (sheet.pageId === ref ||
          sheet.sheetNumber?.trim().toUpperCase() === ref.trim().toUpperCase())
      if (byNumber || byName) found.push({ documentId: index.documentId, pageId: sheet.pageId })
    }
  if (!found.length)
    return `No indexed page “${ref}”${documentId ? ` in “${documentId}”` : ''} (list_sheets with withViews; analyze_document indexes a PDF).`
  if (found.length > 1)
    return `“${ref}” names ${found.length} pages; give documentId (or the page id).`
  const [page] = found
  return {
    ...page,
    fits: fitsOf(fits.fits, page),
  }
}

/** The fits of one page (twin pages read the same view ids, so never across pages). */
const fitsOf = (fits: readonly ViewFit[], page: { documentId: string; pageId: string }) =>
  fits.filter((fit) => fit.documentId === page.documentId && fit.pageId === page.pageId)

/** The fit of the view `ref` names (reader id, entry id, detail number or title) among `fits`. */
export function fitNamed(
  all: readonly ViewFit[],
  ref: string | undefined,
  /** The page the fits are of (R9: a view id names one view of one page); absent: `all` are. */
  page?: { documentId: string; pageId: string },
): ViewFit | string {
  const fits = page ? fitsOf(all, page) : all
  if (!fits.length) return 'The page has no plan view (list_views).'
  if (ref === undefined)
    return fits.length === 1
      ? fits[0]
      : `The page has ${fits.length} plan views; name one with view (${fits.map((fit) => fit.readerViewId).join(', ')}).`
  const wanted = ref.trim().toUpperCase()
  const byId = fits.find(
    (fit) => fit.readerViewId.toUpperCase() === wanted || fit.viewId.toUpperCase() === wanted,
  )
  if (byId) return byId
  const byTitle = fits.filter(
    (fit) => fit.target.sheet?.view === wanted || fit.title?.toUpperCase().includes(wanted),
  )
  if (byTitle.length === 1) return byTitle[0]
  return `No one plan view “${ref}” on the page: ${fits.map((fit) => `${fit.readerViewId} ${fit.title ?? ''}`.trim()).join('; ')}.`
}

const viewInput = z
  .string()
  .min(1)
  .optional()
  .describe(
    'A plan view on the page (list_views: id, detail number or title); default its one plan.',
  )

// ── get_view_fit ─────────────────────────────────────────────────────────────────────────────

const getViewFit = (deps: SetToolDeps) =>
  setTool({
    name: 'get_view_fit',
    title: 'Get view fit',
    description:
      "A plan view's fit to the project grid (LG-3): the grid most plan views of the project agree on (names, families with their angles, offsets and spacings in real mm, an origin at the first crossing; source derived, or saved once a fit was saved), and each view's similarity from its page to the grid: status grid (fitted on the crossings it names, least squares with turn and scale), crossing (one crossing plus the view's scale, no turn: the fallback), saved (a fit saved by fit_view or a pick by hand; fromRevision when kept from another revision of the sheet) or unaligned (reason says why: pick points with fit_view). residualMm and worstMm are real mm (null: nothing checks the fit, two crossings or one); quality good at 25 mm or less, poor above. transform maps PDF points of the page (lower left) to grid mm (x' = a·x + c·y + e, y' = b·x + d·y + f); two views' transforms compose (the one's, then the inverse of the other's) into a view-to-view transform. With pageId (and view when the page has several plans): that view, with each crossing's miss. Without pageId: every plan view of the project (or of documentId).",
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      documentId: z.string().min(1).optional().describe('A PDF of the project.'),
      pageId: drawingPageInput.optional(),
      view: viewInput,
    }),
    async run(host, input) {
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const fits = readViewFits(drawings.indexes, {
        findings: drawings.findings,
        grid: drawings.set?.grid,
        register: drawings.set?.sheets,
      })
      const head = {
        ...(drawings.set && { setId: drawings.set.documentId }),
        grid: projectGridOut(fits.grid),
        ...(drawings.notIndexed.length && { notIndexed: drawings.notIndexed }),
      }
      if (input.pageId === undefined) {
        // A Sheets tab named: every fit of its sheet files.
        const listed =
          input.documentId && input.documentId !== drawings.view?.documentId
            ? fits.fits.filter((fit) => fit.documentId === input.documentId)
            : fits.fits
        const count = (status: ViewFit['status']) =>
          listed.filter((fit) => fit.status === status).length
        return agentOk({
          ...head,
          counts: {
            grid: count('grid'),
            crossing: count('crossing'),
            saved: count('saved'),
            unaligned: count('unaligned'),
          },
          views: capList(listed, MAX_FITS_LISTED).rows.map((fit) => fitOut(fit, false)),
          ...(listed.length > MAX_FITS_LISTED && { more: listed.length - MAX_FITS_LISTED }),
        })
      }
      const page = fitsOnPage(drawings, fits, host, input.documentId, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const fit = fitNamed(page.fits, input.view, page)
      if (typeof fit === 'string') return agentRefusal(fit)
      return agentOk({ ...head, view: fitOut(fit, true) })
    },
  })

// ── fit_view ─────────────────────────────────────────────────────────────────────────────────

const pairInput = z
  .strictObject({
    point: z
      .strictObject({ x: z.number().finite(), y: z.number().finite() })
      .describe('A point on the page, PDF points (lower left).'),
    at: z
      .union([z.string().min(1), z.tuple([z.string().min(1), z.string().min(1)])])
      .optional()
      .describe('The grid crossing it lies on ("D/5" or ["D", "5"]).'),
    grid: z
      .strictObject({ x: z.number().finite(), y: z.number().finite() })
      .optional()
      .describe('Or the project grid point it lies on, real mm from the grid origin.'),
  })
  .describe('A page point and the project grid point it lies on.')

const fitView = (deps: SetToolDeps) =>
  setTool({
    name: 'fit_view',
    title: 'Fit view',
    description:
      "Saves a plan view's fit to the project grid (LG-3, LG8) as a finding of the project, the agent's until the user confirms it. With pairs (two or more: a point on the page in PDF points and the grid crossing it lies on, \"D/5\", or a grid point in mm): the similarity fitted on them (method points), for a view get_view_fit reports unaligned or poor. Without pairs: the fit the index derives for the view, saved as it stands (refused while unaligned). clear: true removes the view's saved fit (back to the derived one). The first saved fit saves the project grid in force too, so the fits keep their meaning. A fit saved on one revision of a sheet stands for its later revisions until their own grid fit does. One undo step on the project (undo with scope project). Returns the view's fit after the change.",
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      documentId: z.string().min(1).optional().describe('A PDF of the project.'),
      pageId: drawingPageInput,
      view: viewInput,
      pairs: z.array(pairInput).min(2).max(20).optional(),
      clear: z.boolean().optional(),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      if (input.clear && input.pairs) return agentRefusal('Give pairs or clear, not both.')
      const drawings = await drawingsFor(deps, host, input)
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const set = drawings.set
      if (!set)
        return agentRefusal(
          'The PDF is in no project: fits are saved in a project (add_to_project).',
        )
      const context = { findings: drawings.findings, grid: set.grid, register: set.sheets }
      const fits = readViewFits(drawings.indexes, context)
      const page = fitsOnPage(drawings, fits, host, input.documentId, input.pageId)
      if (typeof page === 'string') return agentRefusal(page)
      const fit = fitNamed(page.fits, input.view, page)
      if (typeof fit === 'string') return agentRefusal(fit)
      const name = [fit.sheetNumber, fit.title].filter(Boolean).join(' ') || fit.readerViewId
      let label: string
      let change: (project: ProjectDocument) => FitChange
      if (input.clear) {
        if (!fit.finding) return agentRefusal(`${name} has no saved fit.`)
        label = 'Clear fit'
        change = (project) => ({ findings: withoutSavedFit(project.findings ?? [], fit) })
      } else if (input.pairs) {
        const grid = fits.grid
        const picks: FitPick[] = []
        for (const [i, pair] of input.pairs.entries()) {
          const names =
            pair.at === undefined
              ? null
              : typeof pair.at === 'string'
                ? parseGridSpot(pair.at)
                : ([pair.at[0], pair.at[1]] as [string, string])
          let gridMm: Point2 | null = pair.grid ?? null
          if (names) {
            if (!grid) return agentRefusal('There is no project grid to name crossings of.')
            gridMm = gridPoint(grid, names[0], names[1])
            if (!gridMm)
              return agentRefusal(
                `Pair ${i + 1}: the project grid has no crossing ${names.join('/')} (get_view_fit lists its gridlines).`,
              )
          }
          if (!gridMm) return agentRefusal(`Pair ${i + 1} needs at (a grid crossing) or grid.`)
          picks.push({
            pageMm: { x: pair.point.x / PT_PER_MM, y: pair.point.y / PT_PER_MM },
            gridMm,
            ...(names && { at: names }),
          })
        }
        const picked = fitFromPicks(picks)
        if (!picked) return agentRefusal('The points lie together; give points far apart.')
        label = 'Fit view'
        change = (project) =>
          withSavedFit(project, fit, { method: 'points', ...picked, picks }, fits.grid, {
            by: 'agent',
          })
      } else {
        const standing = fitToConfirm(fit)
        if (!standing || fit.status === 'saved')
          return agentRefusal(
            fit.status === 'saved'
              ? `${name} has a saved fit; give pairs to fit it again, or clear.`
              : `${name} is unaligned (${fit.reason}); give pairs: two page points and the grid crossings they lie on.`,
          )
        label = 'Save fit'
        change = (project) => withSavedFit(project, fit, standing, fits.grid, { by: 'agent' })
      }
      let refusal: string | null = null
      const outcome = await deps.editor.edit(
        set.documentId,
        label,
        (current) => {
          const next = change(current)
          if ('refusal' in next) {
            refusal = next.refusal
            return next.refusal
          }
          return reviseProjectDocument(current, (draft) => {
            if (next.findings.length) draft.findings = next.findings
            else delete draft.findings
            if (next.grid) draft.grid = next.grid
          })
        },
        { dryRun: input.dryRun },
      )
      if (!outcome.ok) return agentRefusal(refusal ?? outcome.reason)
      const after = readViewFits(drawings.indexes, {
        findings: outcome.set.findings ?? [],
        grid: outcome.set.grid,
        register: outcome.set.sheets,
      })
      const now = after.fit(fit.documentId, fit.viewId) ?? fit
      return agentOk({
        setId: set.documentId,
        view: fitOut(now, true),
        grid: projectGridOut(after.grid),
        ...changeOut(outcome),
      })
    },
  })

/** The view fit tools over `deps`. */
export function createViewFitTools(deps: SetToolDeps): AnyAgentTool[] {
  return [getViewFit(deps), fitView(deps)] as AnyAgentTool[]
}
