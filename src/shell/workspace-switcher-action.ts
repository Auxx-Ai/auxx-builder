/**
 * Switch workspace… in each app's action registry: the chord `WS` and, through the app's menu
 * actions, its row in the command line at the cursor and in command search. It opens the workspace
 * tile's menu on the workspace submenu (`openWorkspaceSwitcher`). Hidden while there is no
 * switcher: no cloud, signed out (WS7) or Personal only (WS8). Its ribbon place is File (`home:
 * 'file'`), beside Home and Open, so the ribbon's orphan test finds it placed in every app.
 *
 * The apps add the definition to their own lists, as `agentPanelAction` (`./agent/agent-actions.ts`).
 * `WS` was checked against the builder's and the PDF app's chord tables on October 26, 2026
 * (`workspace-switcher-action.test.ts`): neither has `WS`. In the builder `W` already starts chords
 * (`WP`, `WL`, `WI`) and is no key of its own; in the PDF app `W` is Text box, which then waits for
 * a second letter (`chordWaitMs`) as `P` (Pen, and `PB`) does. The Estimator has no letter chords:
 * there it is File's entry alone.
 */
import type { ActionDefinition } from './actions/registry'
import { openWorkspaceSwitcher, workspaceSwitcherShown } from './workspace-switcher'

export const WORKSPACE_SWITCHER_ACTION_ID = 'workspace-switcher'
/** The chord that opens the switcher. */
export const WORKSPACE_SWITCHER_CHORD = 'ws'

/** File › Switch workspace… (`WS`): opens the switcher; hidden without one. */
export function workspaceSwitcherAction<S, R, T, I, M extends string>(
  menu: M,
  icon?: I,
  options: { chord?: boolean } = {},
): ActionDefinition<S, R, T, I, M> {
  const chord = options.chord !== false
  return {
    id: WORKSPACE_SWITCHER_ACTION_ID,
    menu,
    label: 'Switch workspace…',
    ...(chord && { bindings: [{ chord: WORKSPACE_SWITCHER_CHORD }] }),
    command: 'workspace-switcher',
    help: { text: 'Open the workspace switcher: Personal and your team workspaces' },
    ...(icon !== undefined && { icon }),
    surfaces: ['menu'],
    home: 'file',
    visible: () => workspaceSwitcherShown(),
    // Kept in Walk and Sections; an edit session takes only its own keys (switching would ask the
    // running command first anyway, WS10).
    modes: { walk: true, sections: true },
    run: () => {
      openWorkspaceSwitcher()
    },
  }
}
