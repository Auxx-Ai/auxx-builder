/**
 * Standalone PDF OCR controller and React hook. Plain TypeScript state machine + thin
 * `useSyncExternalStore` hook for the status-bar OCR control.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PdfOcrStatusControlProps } from './ocr-status-control'
import type { OcrNeedResult } from './types'

/** Progress snapshot while local OCR is running across one or more pages. */
export interface PdfOcrRunningState {
  done: number
  total: number
  pageLabel?: string
}

/** Pure UI state of the standalone PDF OCR banner and status-bar control. */
export interface PdfOcrUiState {
  need: OcrNeedResult | null
  hasOcr: boolean
  running: PdfOcrRunningState | null
  error: string | null
  dismissed: boolean
}

export const INITIAL_PDF_OCR_UI_STATE: PdfOcrUiState = {
  need: null,
  hasOcr: false,
  running: null,
  error: null,
  dismissed: false,
}

/** Options passed to `runOcrPages` so the controller can report progress and cancel cleanly. */
export interface PdfOcrRunOptions {
  signal: AbortSignal
  onProgress: (progress: PdfOcrRunningState) => void
}

/** Injected async operations for the OCR controller. */
export interface PdfOcrControllerOps {
  checkPageNeed: (pageId: string) => Promise<OcrNeedResult>
  hasPageOcr: (pageId: string) => Promise<boolean>
  runOcrPages: (pageIds: readonly string[], options: PdfOcrRunOptions) => Promise<void>
  clearOcrPages: (pageIds: readonly string[]) => Promise<void>
}

/** Dependencies for `usePdfOcr`. */
export interface PdfOcrDeps extends PdfOcrControllerOps {
  activePageId: string | null
  allPageIds: readonly string[]
}

/** Imperative controller returned by `createPdfOcrController`. */
export interface PdfOcrController {
  getState: () => PdfOcrUiState
  subscribe: (listener: () => void) => () => void
  setPages: (activePageId: string | null, allPageIds: readonly string[]) => void
  runCurrentPage: () => Promise<void>
  runAllPages: () => Promise<void>
  retry: () => Promise<void>
  cancel: () => void
  clearCurrentPage: () => Promise<void>
  dismiss: () => void
  dispose: () => void
}

/** Return value of `usePdfOcr`. */
export interface PdfOcrHookResult {
  state: PdfOcrUiState
  runCurrentPage: () => Promise<void>
  runAllPages: () => Promise<void>
  cancel: () => void
  clearCurrentPage: () => Promise<void>
  dismiss: () => void
  controlProps: PdfOcrStatusControlProps | null
}

/** Clear American-English status-bar banner copy for a page needing OCR. */
export function ocrBannerText(need: OcrNeedResult): string {
  if (!need.needed) return ''
  return need.reason === 'scan' ? 'Scanned page · Run OCR' : 'Stroked CAD text · Run OCR'
}

/** Whether the OCR status-bar control has anything to show for the current state. */
export function hasVisibleOcrControl(state: PdfOcrUiState, hasActivePage: boolean): boolean {
  if (state.running) return true
  if (!hasActivePage) return false
  if (state.error) return true
  if (state.hasOcr) return true
  return Boolean(state.need?.needed && !state.dismissed)
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

function formatOcrError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  if (typeof error === 'string' && error.trim()) return error.trim()
  return 'OCR failed'
}

/** Orders `allPageIds` with `activePageId` first when present so the page in view runs first. */
function orderPagesActiveFirst(
  activePageId: string | null,
  allPageIds: readonly string[],
): string[] {
  if (!activePageId || !allPageIds.includes(activePageId)) return [...allPageIds]
  return [activePageId, ...allPageIds.filter((id) => id !== activePageId)]
}

/**
 * Plain TypeScript controller managing page OCR detection, cancellable OCR runs, cache clearing,
 * and session dismissal.
 */
export function createPdfOcrController(ops: PdfOcrControllerOps): PdfOcrController {
  let state: PdfOcrUiState = INITIAL_PDF_OCR_UI_STATE
  let activePageId: string | null = null
  let allPageIds: readonly string[] = []
  let hasCheckedInitial = false
  let checkGen = 0
  let runGen = 0
  let abortController: AbortController | null = null
  let lastRunScope: 'current' | 'all' = 'current'
  let disposed = false
  const listeners = new Set<() => void>()

  const emit = (next: PdfOcrUiState) => {
    if (disposed) return
    if (
      next.need === state.need &&
      next.hasOcr === state.hasOcr &&
      next.running === state.running &&
      next.error === state.error &&
      next.dismissed === state.dismissed
    ) {
      return
    }
    state = next
    for (const listener of listeners) listener()
  }

  const checkActivePage = (pageId: string) => {
    const gen = ++checkGen
    void Promise.all([ops.hasPageOcr(pageId), ops.checkPageNeed(pageId)]).then(
      ([hasOcr, need]) => {
        if (disposed || gen !== checkGen || activePageId !== pageId) return
        emit({ ...state, hasOcr, need })
      },
      () => {
        if (disposed || gen !== checkGen || activePageId !== pageId) return
        emit({ ...state, hasOcr: false, need: null })
      },
    )
  }

  const setPages = (nextActivePageId: string | null, nextAllPageIds: readonly string[]) => {
    allPageIds = nextAllPageIds
    if (hasCheckedInitial && nextActivePageId === activePageId) return
    hasCheckedInitial = true
    activePageId = nextActivePageId
    if (!nextActivePageId) {
      checkGen++
      emit({ ...state, need: null, hasOcr: false, error: null })
      return
    }
    emit({ ...state, need: null, hasOcr: false, error: null })
    checkActivePage(nextActivePageId)
  }

  const runPages = async (pageIds: readonly string[]) => {
    if (disposed || state.running || pageIds.length === 0) return
    const gen = ++runGen
    const controller = new AbortController()
    abortController = controller
    emit({
      ...state,
      running: { done: 0, total: pageIds.length },
      error: null,
    })
    try {
      await ops.runOcrPages(pageIds, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (disposed || gen !== runGen || controller.signal.aborted) return
          emit({ ...state, running: { ...progress } })
        },
      })
      if (disposed || gen !== runGen || controller.signal.aborted) return
      abortController = null
      const activeDone = activePageId !== null && pageIds.includes(activePageId)
      if (activeDone) checkGen++
      emit({
        ...state,
        running: null,
        error: null,
        hasOcr: activeDone ? true : state.hasOcr,
      })
    } catch (error) {
      if (disposed || gen !== runGen) return
      abortController = null
      if (controller.signal.aborted || isAbortError(error)) {
        emit({ ...state, running: null })
        return
      }
      emit({ ...state, running: null, error: formatOcrError(error) })
    }
  }

  const runCurrentPage = async () => {
    if (!activePageId) return
    lastRunScope = 'current'
    await runPages([activePageId])
  }

  const runAllPages = async () => {
    if (allPageIds.length === 0) return
    lastRunScope = 'all'
    await runPages(orderPagesActiveFirst(activePageId, allPageIds))
  }

  const retry = async () => {
    if (lastRunScope === 'all' && allPageIds.length > 0) {
      await runAllPages()
      return
    }
    await runCurrentPage()
  }

  const cancel = () => {
    if (!abortController) return
    runGen++
    const current = abortController
    abortController = null
    current.abort()
    emit({ ...state, running: null })
  }

  const clearCurrentPage = async () => {
    if (disposed || state.running || !activePageId) return
    const targetPageId = activePageId
    try {
      await ops.clearOcrPages([targetPageId])
      if (disposed || activePageId !== targetPageId) return
      emit({ ...state, hasOcr: false, error: null })
      checkActivePage(targetPageId)
    } catch (error) {
      if (disposed || activePageId !== targetPageId) return
      emit({ ...state, error: formatOcrError(error) })
    }
  }

  const dismiss = () => {
    emit({ ...state, dismissed: true })
  }

  const dispose = () => {
    disposed = true
    checkGen++
    runGen++
    if (abortController) {
      abortController.abort()
      abortController = null
    }
    listeners.clear()
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setPages,
    runCurrentPage,
    runAllPages,
    retry,
    cancel,
    clearCurrentPage,
    dismiss,
    dispose,
  }
}

/** Thin React hook binding `createPdfOcrController` to the active PDF page. */
export function usePdfOcr(deps: PdfOcrDeps): PdfOcrHookResult {
  const opsRef = useRef<PdfOcrControllerOps>(deps)
  opsRef.current = deps

  const [controller] = useState(() =>
    createPdfOcrController({
      checkPageNeed: (pageId) => opsRef.current.checkPageNeed(pageId),
      hasPageOcr: (pageId) => opsRef.current.hasPageOcr(pageId),
      runOcrPages: (pageIds, options) => opsRef.current.runOcrPages(pageIds, options),
      clearOcrPages: (pageIds) => opsRef.current.clearOcrPages(pageIds),
    }),
  )

  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState)

  useEffect(() => {
    controller.setPages(deps.activePageId, deps.allPageIds)
  }, [controller, deps.activePageId, deps.allPageIds])

  useEffect(() => () => controller.dispose(), [controller])

  const hasActivePage = deps.activePageId !== null
  const canRunAll = deps.allPageIds.length > 0

  const controlProps = useMemo<PdfOcrStatusControlProps | null>(() => {
    if (!hasVisibleOcrControl(state, hasActivePage)) return null
    return {
      state,
      canRunAll,
      onRunCurrentPage: () => void controller.runCurrentPage(),
      onRunAllPages: () => void controller.runAllPages(),
      onRetry: () => void controller.retry(),
      onCancel: controller.cancel,
      onClearCurrentPage: () => void controller.clearCurrentPage(),
      onDismiss: controller.dismiss,
    }
  }, [state, hasActivePage, canRunAll, controller])

  return {
    state,
    runCurrentPage: controller.runCurrentPage,
    runAllPages: controller.runAllPages,
    cancel: controller.cancel,
    clearCurrentPage: controller.clearCurrentPage,
    dismiss: controller.dismiss,
    controlProps,
  }
}
