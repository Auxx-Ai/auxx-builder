/**
 * Tools and sessions: starting and ending the canvas tool.
 *
 * `startTool`, `endTool` and `toolDone` are one command over the cancel lists of
 * `registries/pdf-registries.ts`: `startTool` passes its three gates (a modify session, silently; a
 * view-only PDF; a reviewer's PDF) and then runs `START_TOOL_STEPS`; `endTool` and `toolDone` run
 * `END_TOOL_STEPS` (to Select, or to the run's `returnTo`); a change of the followed tab runs
 * `TAB_CHANGE_STEPS`. The steps are registered here, in the order the registry pins, over the
 * root's setters (`deps()`), so the state stays where the root renders it.
 *
 * The commands are bound on the command port: root code declared before the hook calls
 * `toolCommandsOf(runtime)`'s stable functions, never a forward reference.
 *
 * React-free (Biome enforces it); the hook is `use-tools-sessions.ts`.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { useCloudDocuments } from '../../../../../ui/cloud-document'
import { cloudReviewerReason } from '../../../../../ui/cloud-document'
import { reviewerAllowsTool } from '../../../../commands/reviewer'
import { pdfFormatPainter } from '../../../../edit'
import type { PdfDocument } from '../../../../model/document'
import type { PdfSession } from '../../../../session/pdf-session'
import { PDF_HIDE_SIMILAR_TOOL_ID } from '../../../../tools/hide-similar/hide-similar-tool'
import { createPdfPaintBucketTool, appPaintBucketTypeMemory } from '../../../../tools/paint-bucket'
import { PDF_SELECT_TEXT_TOOL_ID } from '../../../../tools/text'
import { toolMarkupTypeId } from '../../../../markup-types/tool-type'
import { PDF_MARKUP_TOOLS, type PdfToolId } from '../../../actions'
import { anyHostedTool } from '../../../app-helpers'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'
import {
  type PdfCancelSteps,
  registerPdfCancelSteps,
  runPdfCancelSteps,
} from '../../registries/pdf-registries'
import { definePdfAppFeature } from '../feature'

/** What `startTool`'s gates and steps read and write; the root's values of the latest render. */
export interface ToolCommandsDeps {
  /** `modifyState.session`: while one runs, `startTool` does nothing (gate G1). */
  modifySession: unknown
  /** The active PDF's view-only reason (`editRefusal`), or null (gate G2). */
  editRefusal: string | null
  activeId: string | null
  session: Pick<PdfSession, 'reviewer'> | null
  sheetStores: Pick<SheetStores, 'projectIdOf'>
  cloudDocuments:
    | Pick<NonNullable<ReturnType<typeof useCloudDocuments>>, 'status'>
    | null
    | undefined
  /** The active tab's selection store (`selection.clear` step). */
  selection: { clear(): void } | null
  /** `toolDone` returns to the run's `returnTo`, read from this render. */
  oneOff: PdfOneOffRun | null
  setOneOff: (run: PdfOneOffRun | null) => void
  setTool: (next: PdfToolId | ((current: PdfToolId) => PdfToolId)) => void
  setSelectedRegionId: (id: null) => void
  setCountPoints: (points: null) => void
  setHolePicks: (picks: null) => void
  setEdgePicks: (picks: null) => void
  setRunLabelFont: (font: null) => void
  setRunLabelText: (text: null) => void
  /** Paint bucket: Fill area's pages and face maps (declared later in the root: a getter). */
  readonly fillSource: NonNullable<Parameters<typeof createPdfPaintBucketTool>[0]>['source']
  concealedIds: { readonly current: ReadonlySet<string> | null }
  activeDocument: PdfDocument | null | undefined
  /** `toast.error` (the gates' refusals). */
  error: (message: string) => void
}

export interface ToolCommands {
  /** Starts a tool by id; `run` for a run of its own (Edit sketch, Create Similar, Continue). */
  startTool(id: PdfToolId, run?: PdfOneOffRun | null): void
  /** Back to Select (and no one-off run). */
  endTool(): void
  /** A tool ended by itself: back to Select, or to the tool its run came from (`returnTo`). */
  toolDone(): void
  /** Starts a one-off run of `tool`, whatever its state (Continue, Add leader, Stamp, Snapshot…). */
  startHostedTool(tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>): void
  /**
   * `PB`: the Paint bucket on Fill area's pages and face maps, the markups hidden in the view no
   * edges.
   */
  startPaintBucket(): void
}

declare module '../../core' {
  interface PdfAppCommands extends ToolCommands {}
}

/** The tool commands on `runtime`'s command port: stable, callable before the hook binds them. */
export function toolCommandsOf(runtime: Pick<PdfAppRuntime, 'commands'>): ToolCommands {
  const { commands } = runtime
  return {
    startTool: commands.startTool,
    endTool: commands.endTool,
    toolDone: commands.toolDone,
    startHostedTool: commands.startHostedTool,
    startPaintBucket: commands.startPaintBucket,
  }
}

/**
 * `startTool`'s gates, as written there: null when the tool may start, `''` for the silent refusal
 * of a modify session, else the message `startTool` toasts.
 */
export function startToolRefusal(deps: ToolCommandsDeps, id: PdfToolId): string | null {
  if (deps.modifySession) return ''
  // A view-only PDF keeps the select tools only (its history refuses edits anyway), and Hide
  // similar, which writes nothing.
  const writesNothing = id === PDF_HIDE_SIMILAR_TOOL_ID
  const { editRefusal } = deps
  if (
    editRefusal &&
    id !== 'select' &&
    id !== 'pan' &&
    id !== PDF_SELECT_TEXT_TOOL_ID &&
    !writesNothing
  )
    return editRefusal
  // A reviewer's PDF keeps the markup tools (its history refuses the other edits anyway).
  const { activeId, session, cloudDocuments } = deps
  const reviewerProject = activeId ? deps.sheetStores.projectIdOf(activeId) : null
  const reviewer =
    (activeId && session?.reviewer(activeId)) ||
    (reviewerProject
      ? cloudReviewerReason(cloudDocuments?.status(reviewerProject) ?? null, true)
      : null)
  if (reviewer && !writesNothing && !reviewerAllowsTool(id, PDF_MARKUP_TOOLS)) return reviewer
  return null
}

/** The three cancel lists' steps over the root's setters (`registerPdfCancelSteps` orders them). */
export function toolCancelSteps(
  deps: () => ToolCommandsDeps,
): PdfCancelSteps<PdfToolId, PdfOneOffRun> {
  return {
    startTool: {
      'painter.end': () => pdfFormatPainter().end(),
      // A drawing tool releases the selection (`releasesSelect`); a tool on the selection keeps it
      // (the registry skips this step for `keepsSelection`).
      'selection.clear': () => deps().selection?.clear(),
      'scaleRegion.clear': () => deps().setSelectedRegionId(null),
      'countPoints.clear': () => deps().setCountPoints(null),
      'holePicks.clear': () => deps().setHolePicks(null),
      'edgePicks.clear': () => deps().setEdgePicks(null),
      'oneOff.set': ({ run }) => deps().setOneOff(run),
      'labelRun.clearFont': () => deps().setRunLabelFont(null),
      'labelRun.clearText': () => deps().setRunLabelText(null),
      'tool.set': ({ tool }) => deps().setTool(tool),
    },
    endTool: {
      'oneOff.clear': () => deps().setOneOff(null),
      'tool.set': ({ to }) => deps().setTool(to),
    },
    tabChange: {
      'oneOff.clear': () => deps().setOneOff(null),
      // Another tab: its own tool state; a drawing tool ends (it drew on the previous tab's pages).
      'tool.toSelectKeepingPan': () =>
        deps().setTool((current) => (current === 'pan' ? current : 'select')),
      'scaleRegion.clear': () => deps().setSelectedRegionId(null),
      // The painter ends with the tab.
      'painter.end': () => pdfFormatPainter().end(),
    },
  }
}

export const toolsSessionsFeature = definePdfAppFeature<
  ToolCommandsDeps,
  ToolCommands & FeatureInstance & { tabChanged(): void }
>('tools-sessions', ({ runtime, deps }) => {
  // Registered once: the steps read `deps()` when they run. The runtime lives as long as the app.
  registerPdfCancelSteps(runtime, toolCancelSteps(deps))
  const startTool = (id: PdfToolId, run: PdfOneOffRun | null = null) => {
    const refusal = startToolRefusal(deps(), id)
    if (refusal !== null) {
      if (refusal) deps().error(refusal)
      return
    }
    runPdfCancelSteps<'startTool', PdfToolId, PdfOneOffRun>(runtime, 'startTool', {
      tool: id,
      run,
      keepsSelection: !!run?.keepsSelection,
    })
  }
  const endTool = () => {
    runPdfCancelSteps<'endTool', PdfToolId, PdfOneOffRun>(runtime, 'endTool', { to: 'select' })
  }
  const toolDone = () => {
    runPdfCancelSteps<'endTool', PdfToolId, PdfOneOffRun>(runtime, 'endTool', {
      to: deps().oneOff?.returnTo ?? 'select',
    })
  }
  const startHostedTool = (tool: { id: string }, run: Omit<PdfOneOffRun, 'tool'> = {}) =>
    startTool(tool.id, { ...run, tool: anyHostedTool(tool) })
  const startPaintBucket = () => {
    const { fillSource, concealedIds, activeDocument } = deps()
    const bucket = createPdfPaintBucketTool({
      source: fillSource,
      hiddenMarkupIds: () => concealedIds.current,
      // The last type per document (PB8, MT9), the bucket's own.
      typeId: activeDocument
        ? toolMarkupTypeId(activeDocument, 'polygon', appPaintBucketTypeMemory)
        : null,
    })
    startHostedTool(bucket)
  }
  const commands: ToolCommands = { startTool, endTool, toolDone, startHostedTool, startPaintBucket }
  runtime.commands.bind(commands)
  return {
    ...commands,
    /** The followed tab changed (`activePresentationId`): `TAB_CHANGE_STEPS`, in order. */
    tabChanged: () => void runPdfCancelSteps(runtime, 'tabChange'),
  }
})
