/**
 * Getting started's step buttons and the agents: the resolved actions as the steps and the agents
 * run them. Moved from `pdf-app.tsx` as it was.
 */
import { useAgentActions } from '../../../../../agent/core/actions'
import type { ResolvedAction } from '../../../../../shell/actions/registry'
import { toast } from '../../../../../ui/components/sonner'
import { useCallback, useRef } from 'react'

/** What it reads of the root's render, by the root's names. */
export interface PdfGettingStartedActionsInput {
  actions: ResolvedAction<
    | 'File'
    | 'Edit'
    | 'View'
    | 'Document'
    | 'Project'
    | 'Markup'
    | 'Measure'
    | 'Takeoff'
    | 'Tools'
    | 'Help'
  >[]
}

export function usePdfGettingStartedActions(input: PdfGettingStartedActionsInput) {
  const { actions } = input
  // Getting started's step buttons run the resolved action, or say why it is unavailable.
  const latestActions = useRef(actions)
  latestActions.current = actions
  const runGettingStartedAction = useCallback((id: string) => {
    const action = latestActions.current.find((candidate) => candidate.id === id)
    // A step whose action is missing or unavailable (Export with no document) does not tick.
    if (!action) return false
    if (action.disabled) {
      toast.info(action.disabledReason ?? 'Not available now')
      return false
    }
    action.run()
    return true
  }, [])
  // Agents run the agent-safe menu actions as resolved here.
  useAgentActions('pdf', actions)
  return { runGettingStartedAction }
}
