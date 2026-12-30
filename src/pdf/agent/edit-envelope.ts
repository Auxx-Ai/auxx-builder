/**
 * The PDF's edit result (`../../agent/core/edit-envelope.ts`): what `commitPlan` and the automation
 * tools committing through the host themselves (`takeoff_beams`, `model_takeoff`, `copy_takeoff`)
 * answer. The owner is `AT-1`'s one owner rule (`./write-owner.ts`): `{ where: 'set', setId }` on a
 * project's Sheets tab, else `{ where: 'pdf', setId: null }`. A refused outcome's reason is put in
 * tool terms (C8) as `commitPlan`'s is.
 */
import { agentOk, agentRefusal } from '../../agent/core/define'
import { type AgentEditOwner, editEnvelope, withEditEnvelope } from '../../agent/core/edit-envelope'
import type { AgentResult } from '../../agent/core/types'
import { conditionMessageInToolTerms } from './condition-refs'
import type { PdfAgentEditOutcome, PdfAgentHost } from './host'
import { inToolTerms } from './kind-fields'
import { pdfWriteOwner } from './write-owner'

/** The outcome of an edit that had nothing to change (a plan without a mutation). */
export const NO_CHANGE: PdfAgentEditOutcome = Object.freeze({ ok: true, changed: false })

/** Where an edit of the open PDF lands (`pdfWriteOwner`), or null when no PDF is open. */
function editOwner(host: PdfAgentHost): AgentEditOwner | null {
  try {
    return pdfWriteOwner(host)
  } catch {
    return null
  }
}

/** A validator's refusal of an edit of `host`'s PDF in tool terms (C8; `commitPlan`'s rule). */
export function pdfRefusalInToolTerms(host: PdfAgentHost, reason: string): string {
  let named = reason
  try {
    named = conditionMessageInToolTerms(host.document(), reason)
  } catch {
    named = reason
  }
  return inToolTerms(named)
}

/**
 * `result` (the tool's own answer) as the edit `outcome` came to (C7): the envelope's fields
 * added, `changes` kept beside them, and the undo step named when it was committed; or the
 * refusal of an outcome that was refused.
 */
export function pdfEditResult(
  host: PdfAgentHost,
  outcome: PdfAgentEditOutcome,
  result: Record<string, unknown>,
  /** The call asked for a dry run (an outcome changing nothing does not say). */
  askedDryRun?: boolean,
): AgentResult<Record<string, unknown>> {
  if (!outcome.ok) return agentRefusal(pdfRefusalInToolTerms(host, outcome.reason))
  const changed = outcome.changed
  const dryRun = askedDryRun === true || (changed && outcome.dryRun === true)
  const envelope = editEnvelope({
    changed,
    dryRun,
    changes: changed ? (outcome.changes ?? null) : null,
    step: changed && !dryRun ? outcome.label : null,
    owner: editOwner(host),
  })
  return agentOk(
    withEditEnvelope(
      {
        ...result,
        ...(changed && outcome.changes ? { changes: outcome.changes } : {}),
      },
      envelope,
    ),
    changed && !dryRun ? outcome.label : undefined,
  )
}
