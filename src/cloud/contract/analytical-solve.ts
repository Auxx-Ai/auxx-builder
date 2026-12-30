import { z } from 'zod'

/**
 * Shared HTTP contract for Structural Analytical Phase 2 FEA solving.
 *
 * Kept free of `src/model` and `src/building` imports so the Cloudflare Worker (`server/`) and
 * headless container (`container/`) can import it without pulling browser/geometry modules.
 * Structurally compatible with `SolverTransport` / `SolverRawOutput` in
 * `src/building/analytical/solver/types.ts`.
 */

export interface AnalyticalSolverRawOutput {
  /** Raw OOFEM `.out` file text per Load Case id. */
  outByCaseId: Readonly<Record<string, string>>
  elapsedMs: number
  solverLabel: string
}

export interface AnalyticalSolverTransport {
  readonly label: string
  solve(request: {
    inputsByCaseId: Readonly<Record<string, string>>
    signal?: AbortSignal
  }): Promise<AnalyticalSolverRawOutput>
}

/** Maximum number of load cases allowed in a single solve request. */
export const ANALYTICAL_SOLVE_MAX_CASES = 32
/** Maximum UTF-8 byte size of a single OOFEM `.in` case file (4 MiB). */
export const ANALYTICAL_SOLVE_MAX_CASE_BYTES = 4 * 1024 * 1024
/** Maximum combined UTF-8 byte size of all OOFEM `.in` case files in one request (16 MiB). */
export const ANALYTICAL_SOLVE_MAX_TOTAL_BYTES = 16 * 1024 * 1024

export const analyticalSolveErrorCodeSchema = z.enum([
  'singular-matrix',
  'solver-failed',
  'timeout',
  'not-configured',
])

export type AnalyticalSolveErrorCode = z.infer<typeof analyticalSolveErrorCodeSchema>

export const analyticalSolveRequestSchema = z.object({
  inputsByCaseId: z.record(z.string().min(1), z.string().min(1)),
  /** Optional cloud document id so the Worker can route to that document's warm container. */
  documentId: z.string().min(1).optional(),
})

export type AnalyticalSolveRequest = z.infer<typeof analyticalSolveRequestSchema>

export const analyticalSolveSuccessSchema = z.object({
  ok: z.literal(true),
  outByCaseId: z.record(z.string(), z.string()),
  elapsedMs: z.number().nonnegative(),
  solverLabel: z.string(),
})

export const analyticalSolveFailureSchema = z.object({
  ok: z.literal(false),
  code: analyticalSolveErrorCodeSchema,
  message: z.string(),
})

export const analyticalSolveResponseSchema = z.discriminatedUnion('ok', [
  analyticalSolveSuccessSchema,
  analyticalSolveFailureSchema,
])

export type AnalyticalSolveResponse = z.infer<typeof analyticalSolveResponseSchema>

/** Structured error thrown by `createHttpSolverTransport` when the backend returns a failure. */
export class AnalyticalSolveError extends Error {
  readonly code: AnalyticalSolveErrorCode

  constructor(code: AnalyticalSolveErrorCode, message: string) {
    super(message)
    this.name = 'AnalyticalSolveError'
    this.code = code
  }
}

export interface HttpSolverTransportOptions {
  /** Optional cloud document id forwarded in the request body. */
  documentId?: string
  /** Display label for the transport (default `'OOFEM (Cloud)'`). */
  label?: string
  /** Additional request headers (e.g. bearer token for direct container/dev calls). */
  headers?: Readonly<Record<string, string>>
}

function statusToErrorCode(status: number): AnalyticalSolveErrorCode {
  if (status === 503) return 'not-configured'
  if (status === 504 || status === 408) return 'timeout'
  return 'solver-failed'
}

/**
 * Creates a `SolverTransport` that POSTs OOFEM `.in` payloads to an HTTP solve endpoint
 * (such as `/v1/analytical/solve` or a local dev OOFEM server).
 */
export function createHttpSolverTransport(
  endpointUrl: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  options?: HttpSolverTransportOptions,
): AnalyticalSolverTransport {
  const label = options?.label ?? 'OOFEM (Cloud)'
  return {
    label,
    async solve({ inputsByCaseId, signal }): Promise<AnalyticalSolverRawOutput> {
      const payload: AnalyticalSolveRequest = {
        inputsByCaseId: { ...inputsByCaseId },
        ...(options?.documentId ? { documentId: options.documentId } : {}),
      }
      let response: Response
      try {
        // `credentials: 'include'` is a browser Fetch option omitted from Cloudflare Workers'
        // `RequestInit` type, so we assemble the init object structurally.
        const init: Record<string, unknown> = {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            ...options?.headers,
          },
          body: JSON.stringify(payload),
          ...(signal ? { signal } : {}),
        }
        response = await fetchImpl(endpointUrl, init as RequestInit)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          throw error
        }
        const message = error instanceof Error ? error.message : String(error)
        throw new AnalyticalSolveError(
          'solver-failed',
          `Could not reach the structural solver service: ${message}`,
        )
      }

      const raw = await response.json().catch(() => null)
      const parsed = analyticalSolveResponseSchema.safeParse(raw)
      if (parsed.success) {
        if (parsed.data.ok) {
          return {
            outByCaseId: parsed.data.outByCaseId,
            elapsedMs: parsed.data.elapsedMs,
            solverLabel: parsed.data.solverLabel,
          }
        }
        throw new AnalyticalSolveError(parsed.data.code, parsed.data.message)
      }

      const fallbackMessage =
        response.status === 401
          ? 'Sign in to run cloud structural analysis.'
          : response.status === 503
            ? 'Structural analysis solver is not configured on this server.'
            : `Structural solver request failed with HTTP ${response.status}.`
      throw new AnalyticalSolveError(statusToErrorCode(response.status), fallbackMessage)
    },
  }
}
