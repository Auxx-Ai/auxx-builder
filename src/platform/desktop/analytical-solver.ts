/**
 * Renderer-side desktop offline FEA solver transport (`AMS-6A`).
 *
 * Lives in `src/platform/desktop/` so `window.auxxDesktop` access stays inside the desktop
 * platform boundary (`scripts/desktop-bridge.mjs`).
 */
import {
  type AnalyticalSolverRawOutput,
  type AnalyticalSolverTransport,
  AnalyticalSolveError,
  analyticalSolveResponseSchema,
} from '../../cloud/contract/analytical-solve'
import type { AuxxDesktopBridge } from './bridge-types'

export const DESKTOP_SOLVER_LABEL = 'OOFEM (Offline Desktop)'

function currentDesktopBridge(override?: AuxxDesktopBridge): AuxxDesktopBridge | undefined {
  if (override !== undefined) return override
  return typeof globalThis.window === 'object' ? globalThis.window.auxxDesktop : undefined
}

/** True when running inside the Electron desktop app with the offline analytical solver bridge. */
export function isDesktopAnalyticalSolverAvailable(bridge?: AuxxDesktopBridge): boolean {
  return typeof currentDesktopBridge(bridge)?.analyticalSolve === 'function'
}

/**
 * Creates a `SolverTransport` backed by the Electron main process's local OOFEM sidecar
 * (`window.auxxDesktop.analyticalSolve`).
 */
export function createDesktopSolverTransport(
  bridge?: AuxxDesktopBridge,
): AnalyticalSolverTransport {
  return {
    label: DESKTOP_SOLVER_LABEL,
    async solve({ inputsByCaseId, signal }): Promise<AnalyticalSolverRawOutput> {
      if (signal?.aborted) {
        throw new DOMException('Structural analysis was canceled.', 'AbortError')
      }

      const solveFn = currentDesktopBridge(bridge)?.analyticalSolve
      if (typeof solveFn !== 'function') {
        throw new AnalyticalSolveError(
          'not-configured',
          'Offline desktop structural solver is not available in this environment.',
        )
      }

      let rawResponse: unknown
      try {
        rawResponse = await solveFn({ inputsByCaseId: { ...inputsByCaseId } })
      } catch (error) {
        if (error instanceof AnalyticalSolveError) throw error
        if (error instanceof DOMException && error.name === 'AbortError') throw error
        const message = error instanceof Error ? error.message : String(error)
        throw new AnalyticalSolveError(
          'solver-failed',
          `Desktop structural solver failed: ${message}`,
        )
      }

      if (signal?.aborted) {
        throw new DOMException('Structural analysis was canceled.', 'AbortError')
      }

      const parsed = analyticalSolveResponseSchema.safeParse(rawResponse)
      if (!parsed.success) {
        throw new AnalyticalSolveError(
          'solver-failed',
          'Desktop structural solver returned an invalid response.',
        )
      }

      if (!parsed.data.ok) {
        throw new AnalyticalSolveError(parsed.data.code, parsed.data.message)
      }

      return {
        outByCaseId: parsed.data.outByCaseId,
        elapsedMs: parsed.data.elapsedMs,
        solverLabel: parsed.data.solverLabel,
      }
    },
  }
}
