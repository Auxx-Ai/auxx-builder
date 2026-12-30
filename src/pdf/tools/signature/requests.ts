/**
 * What the Signature tool hands to the app: the choices of its bar's Signature dropdown. Using
 * another saved signature needs its picture in the asset store (async), "New signature…" and "Edit
 * signatures…" need the Signatures dialog, so none of them can be done by the pure reducer. The
 * dropdown emits the choice as a typed value (`signatureRequestValue`), the tool's step carries it
 * as `request`, and the app answers it.
 *
 * WIRING for `SIG-f`: host the tool through `withSignatureRequests(tool, onRequest)`, as the
 * Calibrate tool (`../calibrate/requests`), so the request reaches the app without a change to
 * `usePdfToolHost`. In `onRequest`:
 * - `use`: `signatureToolRun(findSignature(book, signatureId), mark, session)` and start the tool
 *   again with the new run (the running one ends with `finish`, which places nothing);
 * - `new`: open the Signatures dialog on a new signature; its Done arms the tool with it (G2);
 * - `edit`: open the Signatures dialog, on `signatureId`'s page when given, else on its list.
 */
import type { PdfSignatureMarkRole } from '../../model/stamp'
import { PDF_SIGNATURE_MARK_ROLES } from '../../model/stamp'
import type { PdfHostedTool, PdfToolContext, PdfToolEvent, PdfToolStep } from '../common'

/** A choice of the Signature dropdown the app answers. */
export type PdfSignatureRequest =
  /** Place this saved signature's mark from now on. */
  | { kind: 'use'; signatureId: string; mark: PdfSignatureMarkRole }
  /** "New signature…": the dialog on a new signature. */
  | { kind: 'new' }
  /** "Edit signatures…": the dialog, on the signature in use when it is a saved one. */
  | { kind: 'edit'; signatureId?: string }

/** The request as the dropdown emits it (a bar field emits a number, string or boolean). */
export const signatureRequestValue = (request: PdfSignatureRequest): string =>
  JSON.stringify(request)

/** The request of an emitted value, or null when it is none. */
export function parseSignatureRequest(value: unknown): PdfSignatureRequest | null {
  if (typeof value !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const { kind, signatureId, mark } = parsed as Record<string, unknown>
  const id = typeof signatureId === 'string' && signatureId ? signatureId : null
  if (kind === 'new') return { kind: 'new' }
  if (kind === 'edit') return id ? { kind: 'edit', signatureId: id } : { kind: 'edit' }
  if (kind === 'use' && id) {
    const role = PDF_SIGNATURE_MARK_ROLES.find((each) => each === mark)
    return role ? { kind: 'use', signatureId: id, mark: role } : null
  }
  return null
}

/** A step of the Signature tool: a plain tool step that may carry a request for the app. */
export interface PdfSignatureToolStep<S> extends PdfToolStep<S> {
  request?: PdfSignatureRequest
}

/** The Signature tool: a hosted tool whose steps may carry a request. */
export interface PdfSignatureTool<S> extends PdfHostedTool<S> {
  reduce(state: S, event: PdfToolEvent, context: PdfToolContext): PdfSignatureToolStep<S>
}

/**
 * The tool as the host runs it: every step's request goes to `onRequest` (the app arms another
 * signature or opens the Signatures dialog), the rest is unchanged.
 */
export function withSignatureRequests<S>(
  tool: PdfSignatureTool<S>,
  onRequest: (request: PdfSignatureRequest) => void,
): PdfHostedTool<S> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      if (step.request) onRequest(step.request)
      return step
    },
  }
}
