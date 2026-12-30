import { PDF_ONLY } from '../../config/app-edition'
import { AGENT_PANEL_ACTION_ID, ASK_AGENT_ACTION_ID } from '../../shell/agent/agent-actions'
import { WORKSPACE_SWITCHER_ACTION_ID } from '../../shell/workspace-switcher-action'

/** Takeoff › Set up's book entries: one per template of a project of several trades (WB36). */
export const TEMPLATE_SLOTS = [0, 1, 2, 3, 4, 5] as const
export const templateSlotActionId = (slot: number) => `takeoff-set-up-book-${slot}`

/**
 * What leads to something Auxx PDF as its own app lacks: designs, estimates and cost books (the
 * takeoff templates are theirs), the Agent panel and workspaces. Its table leaves them out, so its
 * menus, ribbon, Keyboard page and help do too.
 */
const FULL_APP_ACTION_IDS: ReadonlySet<string> = new Set([
  'switch-to-design',
  'show-model-on-sheet',
  'estimate-cost',
  'takeoff-set-up',
  ...TEMPLATE_SLOTS.map(templateSlotActionId),
  'takeoff-add-template',
  AGENT_PANEL_ACTION_ID,
  ASK_AGENT_ACTION_ID,
  WORKSPACE_SWITCHER_ACTION_ID,
  'move-to-organization',
])

/** The actions of `definitions` this app offers. */
export const offeredActions = <T extends { id: string }>(
  definitions: readonly T[],
): readonly T[] =>
  PDF_ONLY ? definitions.filter(({ id }) => !FULL_APP_ACTION_IDS.has(id)) : definitions
