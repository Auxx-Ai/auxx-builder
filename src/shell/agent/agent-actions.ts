/**
 * The Agent panel's commands in each app's action registry (in-app agent plan, IA23, "Selection
 * actions"): View › Agent with the chord `AI`, and right-click › Ask agent about this. Both are
 * hidden while the agent is off (IA25). The apps add these definitions to their own lists, so
 * their menus, command search, chord tables and shortcut help read them as any other command.
 *
 * `AI` was checked against every chord table on October 22, 2026: the builder's
 * (`EDITOR_ACTION_REGISTRY`) and the PDF app's (`PDF_ACTION_DEFINITIONS`, the form and sketch
 * session chords) have no `AI`, and `A` already starts chords in both (`AL`, `AR`, `AW`; `AG`,
 * `AT`), so its single key waits as before. The Estimator has no letter chords (⌘ shortcuts only;
 * its grid takes typed letters), so there it is View › Agent alone.
 */
import { formatBinding, pressMatches, type KeyPress } from '../actions/keys'
import type { ActionDefinition } from '../actions/registry'
import { agentShown } from './host'
import { askAgentAbout, toggleAgentPanel } from './store'
import type { AgentContextChip } from './types'

export const AGENT_PANEL_ACTION_ID = 'agent-panel'
export const ASK_AGENT_ACTION_ID = 'ask-agent'
/** The chord that opens and closes the panel. */
export const AGENT_CHORD = 'ai'
/**
 * ⌘J / Ctrl+J in every app, the Estimator included (Notion and Superhuman use it for AI). Free in
 * every app's keys; Chrome's Ctrl+J (Downloads) yields to a page.
 */
export const AGENT_BINDING: KeyPress = { mod: true, key: 'j' }

/** The Agent panel's shortcut as the buttons' tooltips show it (`⌘J`, `Ctrl+J`). */
export const agentShortcut = () => formatBinding(AGENT_BINDING)

/** Whether a key event is the Agent panel's shortcut (⌘J or Ctrl+J, no Shift or Alt). */
export function isAgentShortcut(event: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}): boolean {
  return pressMatches(AGENT_BINDING, event)
}

/**
 * View › Agent (⌘J, and the chord `AI` where the app has chords): opens or closes the panel; while
 * floating, docks it back. The shortcut itself is handled by the panel host (`agent-panel-host.tsx`).
 */
export function agentPanelAction<S, R, T, I, M extends string>(
  menu: M,
  icon?: I,
  options: { chord?: boolean } = {},
): ActionDefinition<S, R, T, I, M> {
  const chord = options.chord !== false
  return {
    id: AGENT_PANEL_ACTION_ID,
    menu,
    label: 'Agent',
    ...(chord && { bindings: [{ chord: AGENT_CHORD }] }),
    command: 'agent-panel',
    // ⌘/Ctrl J is the panel host's (`agent-panel-host.tsx`), captured before the apps' keys.
    externalKeys: [AGENT_BINDING],
    help: {
      text: 'Open the Agent panel, or close it from inside',
    },
    ...(icon !== undefined && { icon }),
    surfaces: ['menu'],
    visible: () => agentShown(),
    // Walk and Sections keep it; an edit session takes only its own keys, as every other command
    // (the rail and menu bar buttons still open the panel there).
    modes: { walk: true, sections: true },
    run: () => toggleAgentPanel(),
  }
}

/**
 * Right-click › Ask agent about this: opens the panel with the selection as a chip, on the open
 * conversation or a new one. `chip` reads the selection from the app's runtime (IA-5 adds what
 * each kind says about itself).
 */
export function askAgentAction<S, R, T, I, M extends string>(
  menu: M,
  hasSelection: (state: S) => boolean,
  chip: (runtime: R) => AgentContextChip | null,
  icon?: I,
): ActionDefinition<S, R, T, I, M> {
  return {
    id: ASK_AGENT_ACTION_ID,
    menu,
    label: 'Ask agent about this',
    separator: true,
    ...(icon !== undefined && { icon }),
    surfaces: ['menu', 'context'],
    visible: (state) => agentShown() && hasSelection(state),
    // Something is selected; `visible` also hides it with the panel.
    appliesToSelection: hasSelection,
    modes: { walk: false, sketchSession: false },
    run: (runtime) => {
      const next = chip(runtime)
      if (next) askAgentAbout(next)
    },
  }
}

/** A selection chip: "3 items", "1 markup". */
export function selectionChip(
  ids: readonly string[],
  noun: { one: string; many: string },
  data?: Record<string, unknown>,
): AgentContextChip | null {
  if (!ids.length) return null
  return {
    id: `selection:${ids.join(',')}`,
    kind: 'selection',
    label: `${ids.length} ${ids.length === 1 ? noun.one : noun.many}`,
    data: { ids: [...ids], ...data },
  }
}
