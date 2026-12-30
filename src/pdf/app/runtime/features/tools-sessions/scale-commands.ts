/**
 * The scale commands (Scales across pages `SP-1` to `SP-3`): Choose scale, Set scale…, Copy scale
 * from…, Detect scales…, and Calibrate's Scale list (S1, S4), over the pages the Pages panel
 * selects. Bound on the command port.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import type { PdfApplyTo } from '../../../../commands/calibrations'
import { pageScaleMatches } from '../../../../measure/detect-scales'
import {
  appDetectScalesIndex,
  type DetectScalesStore,
} from '../../../../measure/detect-scales-index'
import { reducedPrintMessage, reducedPrintOf } from '../../../../measure/reduced-print'
import { pdfScaleList, scaleListEntry } from '../../../../measure/scale-list'
import { scaleChoiceMutation } from '../../../../measure/ui/calibrate-model'
import type { PdfDocument } from '../../../../model/document'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { createPagesBrowserStore } from '../../../../panel/pages-browser/pages-browser-store'
import { pageViewports } from '../../../../store/page-viewports'
import { PDF_CALIBRATE_TOOL_ID, type PdfCalibrateToolState } from '../../../../tools/calibrate'
import { toast } from '../../../../../ui/components/sonner'
import { refuseOr } from '../../../app-helpers'
import type { DialogRequests } from '../../../dialog-requests'
import type { useScaleSuggestions } from '../../../scale-suggestions'
import { definePdfAppFeature } from '../feature'
import { toolCommandsOf } from './tools-sessions'

type Point = { x: number; y: number }

export interface ScaleCommandsDeps {
  activeDocument: PdfDocument | null | undefined
  activeId: string | null
  activePresentationId: string | null
  activeStore: (Parameters<typeof pageViewports>[0] & DetectScalesStore) | null | undefined
  setCalibrateRequest: (request: DialogRequests['calibrateRequest']) => void
  setCopyScaleRequest: (request: DialogRequests['copyScaleRequest']) => void
  setDetectRequest: (request: DialogRequests['detectRequest']) => void
  /** The last page point the pointer was over: Calibrate's list target. */
  lastHover: { readonly current: { pageId: string; point: Point } | null }
  currentPageNow: () => string | null
  /** The running tool's state (`toolHost.state`): Calibrate's Apply to. */
  toolState: unknown
  pagesBrowserState: Pick<ReturnType<typeof createPagesBrowserStore>, 'selectedPages'>
  scaleListFamily: 'imperial' | 'metric'
  scaleSuggestionsRef: { readonly current: ReturnType<typeof useScaleSuggestions> }
  runCommand: PdfRunCommand
}

export interface ScaleCommands {
  chooseScale(pageId: string, point?: Point): void
  /**
   * Calibrate in the touch bar: Choose scale, starting on the scale Detect scales finds on the page
   * (the drawing index, then the file's `/VP`), else the first the page's text names.
   */
  chooseFoundScale(pageId: string): Promise<void>
  /** S4: a scale chosen from the list on a page that looks printed reduced warns, nothing more. */
  warnIfReduced(pageIds: readonly string[]): void
  /** Where Calibrate's Scale list calibrates: the page or region last hovered, else this page. */
  scaleListTarget(): { pageId: string; point?: Point } | null
  calibrateApplyTo(): PdfApplyTo
  /** The Pages panel's selection in the active document, else none. */
  selectedPagesNow(): string[]
  /**
   * The pages a scale command acts on: `pageIds` from a Pages panel row, else the panel's
   * selection, else the current page; Selected pages names them when there are any.
   */
  scaleCommandPages(pageIds?: readonly string[]): {
    target: { kind: 'selected' } | { kind: 'this' }
    pageIds: string[]
  }
  /** Set scale…: the Calibrate dialog without points, Apply to on the pages. */
  setScaleForPages(pageIds?: readonly string[]): void
  /** Copy scale from…: the Copy scale dialog, its target picker on the pages. */
  copyScaleFrom(pageIds?: readonly string[]): void
  /** Detect scales…: the pages given, else All pages. */
  detectScales(pageIds?: readonly string[]): void
  /** Detect scales' second source after the drawing index (AS12): the file's `/VP` of a page. */
  readPageViewports(pageId: string): ReturnType<typeof pageViewports>
  /** S1: a row of Calibrate's Scale list calibrates at once (one undo step); Custom… asks. */
  chooseFromScaleList(key: string): void
}

declare module '../../core' {
  interface PdfAppCommands extends ScaleCommands {}
}

/** Calibrate's Scale list family for the app's units. */
export const scaleListFamilyOf = (units: string): 'imperial' | 'metric' =>
  units === 'in' ? 'imperial' : 'metric'

export const scaleCommandsFeature = definePdfAppFeature<
  ScaleCommandsDeps,
  ScaleCommands & FeatureInstance
>('tools-sessions.scale', ({ runtime, deps }) => {
  const { startTool } = toolCommandsOf(runtime)
  const refused = (refusal: string | null) => {
    refuseOr(refusal)
  }
  const commands: ScaleCommands = {
    chooseScale: (pageId, point) =>
      deps().setCalibrateRequest({
        kind: 'choose-scale',
        pageId,
        ...(point ? { point } : {}),
      }),
    async chooseFoundScale(pageId) {
      const { activeDocument, activeStore, activeId } = deps()
      const page = activeDocument?.pages.find((candidate) => candidate.id === pageId)
      if (!activeDocument || !activeStore || !page) return commands.chooseScale(pageId)
      const [reading, viewports] = await Promise.all([
        appDetectScalesIndex()
          .read({ ...activeDocument, pages: [page] }, activeStore)
          .catch(() => null),
        commands.readPageViewports(pageId).catch(() => []),
      ])
      // Another tab came to the front meanwhile.
      if (deps().activeId !== activeId) return
      const found =
        pageScaleMatches(reading?.get(pageId) ?? null, viewports)[0] ??
        deps().scaleSuggestionsRef.current(pageId)[0]
      deps().setCalibrateRequest({
        kind: 'choose-scale',
        pageId,
        ...(found
          ? { found: { ratio: found.ratio, family: found.family, label: found.label } }
          : {}),
      })
    },
    warnIfReduced(pageIds) {
      const pages = deps().activeDocument?.pages ?? []
      for (const pageId of pageIds) {
        const page = pages.find((candidate) => candidate.id === pageId)
        const reduced = page && reducedPrintOf(page)
        if (!reduced) continue
        toast.warning(
          reducedPrintMessage(reduced, pageId === pageIds[0] ? undefined : page.label),
          {
            id: 'pdf-reduced-print',
            action: {
              label: 'Calibrate by two points',
              onClick: () => startTool(PDF_CALIBRATE_TOOL_ID),
            },
            cancel: { label: 'Keep', onClick: () => {} },
          },
        )
        return
      }
    },
    scaleListTarget() {
      const { lastHover, activeDocument, currentPageNow } = deps()
      const hover = lastHover.current
      if (hover && activeDocument?.pages.some((page) => page.id === hover.pageId))
        return { pageId: hover.pageId, point: hover.point }
      const pageId = currentPageNow()
      return pageId ? { pageId } : null
    },
    calibrateApplyTo: () =>
      (deps().toolState as PdfCalibrateToolState | null)?.applyTo ?? {
        kind: 'this',
      },
    selectedPagesNow() {
      const { activeDocument, activePresentationId, pagesBrowserState } = deps()
      const pages = activeDocument?.pages ?? []
      const chosen = new Set(
        activePresentationId ? pagesBrowserState.selectedPages(activePresentationId) : [],
      )
      return pages.filter((page) => chosen.has(page.id)).map((page) => page.id)
    },
    scaleCommandPages(pageIds) {
      const pages = pageIds?.length ? [...pageIds] : commands.selectedPagesNow()
      const pageId = deps().currentPageNow()
      return pages.length
        ? { target: { kind: 'selected' } as const, pageIds: pages }
        : {
            target: { kind: 'this' } as const,
            pageIds: pageId ? [pageId] : [],
          }
    },
    setScaleForPages(pageIds) {
      const { target, pageIds: pages } = commands.scaleCommandPages(pageIds)
      if (!pages.length) return
      const pageId = deps().currentPageNow()
      deps().setCalibrateRequest({
        kind: 'choose-scale',
        pageId: pageId && pages.includes(pageId) ? pageId : pages[0],
        applyTo: target,
        ...(target.kind === 'selected' ? { selectedPageIds: pages } : {}),
      })
    },
    copyScaleFrom(pageIds) {
      const { target, pageIds: pages } = commands.scaleCommandPages(pageIds)
      deps().setCopyScaleRequest({
        target: target.kind === 'selected' ? target : { kind: 'all' },
        ...(target.kind === 'selected' ? { selectedPageIds: pages } : {}),
      })
    },
    detectScales: (pageIds) =>
      deps().setDetectRequest(
        pageIds?.length
          ? { target: { kind: 'selected' }, selectedPageIds: [...pageIds] }
          : { target: { kind: 'all' } },
      ),
    readPageViewports: async (pageId) => {
      const { activeId, activeStore } = deps()
      return activeId && activeStore
        ? pageViewports(activeStore, { documentId: activeId, pageId })
        : []
    },
    chooseFromScaleList(key) {
      const target = commands.scaleListTarget()
      const { activeDocument, scaleSuggestionsRef, scaleListFamily, setCalibrateRequest } = deps()
      if (!activeDocument || !target) return
      const sections = pdfScaleList(
        activeDocument,
        scaleSuggestionsRef.current(target.pageId),
        scaleListFamily,
      )
      const entry = scaleListEntry(sections, key)
      if (!entry) return
      if (entry.kind === 'custom') {
        setCalibrateRequest({
          kind: 'choose-scale',
          ...target,
          custom: true,
          applyTo: commands.calibrateApplyTo(),
        })
        return
      }
      const built = scaleChoiceMutation(
        activeDocument,
        target,
        entry,
        commands.calibrateApplyTo(),
        scaleListFamily,
        commands.selectedPagesNow(),
      )
      if (!built.ok) return refused(built.error)
      const refusal = deps().runCommand(built.mutation)
      if (refusal) return refused(refusal)
      commands.warnIfReduced(built.pageIds)
    },
  }
  runtime.commands.bind(commands)
  return commands
})
