/**
 * Apply of Auto-setup and of the saved Visual Searches' changes, each one undo step with Undo in
 * its toast; out of `pdf-app.tsx`. The `useAutoSetup` hook stays in the root.
 */
import { toast } from '../../../ui/components/sonner'
import {
  AUTO_SETUP_LABEL,
  type AutoSetupSelection,
  autoSetupAppliedText,
  autoSetupMutation,
} from '../../auto-setup/model'
import type { AutoSetupLive } from '../../auto-setup/use-auto-setup'
import { pdfCommandRefusal } from '../../inspector'
import type { PdfSession } from '../../session/pdf-session'
import { pdfAuthorStore } from '../../settings'
import {
  applyVisualSearchChangesMutation,
  VISUAL_SEARCH_APPLY_LABEL,
  type VisualSearchApplied,
  type VisualSearchChanges,
  visualSearchAppliedText,
} from '../../visual-search/revisions'
import type { SheetStores } from '../use-sheet-stores'

export interface ApplySetupChangesDeps {
  autoSetup: Pick<AutoSetupLive, 'setup' | 'markSeen'>
  activeId: string | null
  session: PdfSession | null
  sheetStores: Pick<SheetStores, 'storeFor' | 'run' | 'undo'>
}

export function createApplySetupChanges(deps: ApplySetupChangesDeps) {
  const { autoSetup, activeId, session, sheetStores } = deps
  const applyAutoSetup = (selection: AutoSetupSelection): string | null => {
    const setup = autoSetup.setup
    const id = activeId
    if (!setup || !id || !session) return 'Open a PDF first.'
    if (setup.documentId !== id) return 'The PDF in front changed. Open Auto-setup again.'
    // L2: the steps the store would refuse are skipped, the rest applied.
    const check = sheetStores.storeFor(id)?.checkView
    const plan = autoSetupMutation(setup, selection, { check })
    if (typeof plan === 'string') return plan
    const refusal = pdfCommandRefusal(sheetStores.run(id, plan.mutate, { label: AUTO_SETUP_LABEL }))
    if (refusal) return refusal
    autoSetup.markSeen(true)
    const notify = plan.skipped.length ? toast.warning : toast.success
    notify(autoSetupAppliedText(plan.applied, plan.skipped), {
      action: { label: 'Undo', onClick: () => sheetStores.undo(id) },
    })
    return null
  }
  // Saved Visual Searches re-run on new and revised sheets: the footer's changes badge; Apply
  // updates the counts in one undo step.
  const applyVisualSearchChanges = (changes: readonly VisualSearchChanges[]): string | null => {
    const id = activeId
    if (!id || !session) return 'Open a PDF first.'
    let applied: VisualSearchApplied | null = null
    const refusal = pdfCommandRefusal(
      sheetStores.run(
        id,
        applyVisualSearchChangesMutation(changes, {
          author: pdfAuthorStore().current(),
          onApplied: (done) => (applied = done),
        }),
        { label: VISUAL_SEARCH_APPLY_LABEL },
      ),
    )
    if (refusal) return refusal
    if (applied)
      toast.success(visualSearchAppliedText(applied), {
        action: { label: 'Undo', onClick: () => sheetStores.undo(id) },
      })
    return null
  }
  return { applyAutoSetup, applyVisualSearchChanges }
}
