/**
 * The Help menu every app shows in the settings tile (as regrouped November 9): one order, in four
 * groups with a separator between two of them, and the tutorials with the sample in a **Tutorials**
 * submenu. Each app keeps its own actions (its ids are the Preferences rows' and the specs'); it
 * names them here (`helpMenuGroups`) for its menu structure's layout, and takes the shared labels
 * and the submenu from this file.
 *
 *   Help center, Getting started, Tutorials ▸ (the tutorials, then the sample)
 *   Keyboard shortcuts, Performance
 *   Set up Auxx…
 *   About Auxx Builder
 *
 * Keyboard shortcuts is the one shortcuts entry: the shared action that owns the chord `KY`
 * (`keyboardSettingsAction`), so the row shows the chord, opening Preferences › Keyboard on the
 * app's filter. Performance toggles the floating Performance window (`src/shell/ui/performance/`)
 * through `requestPerformance`, the same in every app.
 */
import { APP_NAME } from '../config/app-edition'
import { among, type MenuAction, type MenuSubmenu } from './actions/menu-structure'

/** Help › Help center's label in every app. */
export const HELP_CENTER_LABEL = 'Help center'
/** Help › About's label in every app. */
export const HELP_ABOUT_LABEL = `About ${APP_NAME}`
/** Help › Keyboard shortcuts' label in every app. */
export const HELP_SHORTCUTS_LABEL = 'Keyboard shortcuts'
/** Help › Performance's label in every app. */
export const HELP_PERFORMANCE_LABEL = 'Performance'
/** Help › Set up Auxx…'s label in every app. */
export const HELP_SET_UP_LABEL = 'Set up Auxx…'
/** The title of Help's submenu of tutorials. */
export const HELP_TUTORIALS_TITLE = 'Tutorials'
/** The prefix of a tutorial's label outside the submenu (the search's rows), cut inside it. */
export const HELP_TUTORIAL_PREFIX = 'Tutorial: '

/** An app's Help actions by role, as ids; an app without a role leaves it out. */
export interface HelpMenuIds {
  /** Opens the help center at the app's articles (`openHelpCenter`): the menu's first row. */
  helpCenter?: string
  gettingStarted?: string
  tutorials?: readonly string[]
  /** The app's sample document: the last row of the Tutorials submenu. */
  sample?: string
  /** More than one where a second entry stands in (the builder's read-only list in the embed). */
  shortcuts?: string | readonly string[]
  /** Toggles the floating Performance window (`requestPerformance`). */
  performance?: string
  setUp?: string
  about?: string
}

/** The ids of the Tutorials submenu's rows, in order: the tutorials, then the sample. */
export const helpTutorialIds = (ids: HelpMenuIds): string[] => [
  ...(ids.tutorials ?? []),
  ...(ids.sample ? [ids.sample] : []),
]

/** Help's groups for a menu structure's layout (`MenuLayout`): the shared order of every app. */
export function helpMenuGroups(ids: HelpMenuIds): string[][] {
  const one = (id: string | readonly string[] | undefined) =>
    id === undefined ? [] : typeof id === 'string' ? [id] : [...id]
  return [
    [...one(ids.helpCenter), ...one(ids.gettingStarted), ...helpTutorialIds(ids)],
    [...one(ids.shortcuts), ...one(ids.performance)],
    one(ids.setUp),
    one(ids.about),
  ].filter((group) => group.length > 0)
}

/** Help › Tutorials for a menu structure's submenu table: the tutorials and the sample. */
export function helpTutorialsSubmenu<A extends MenuAction>(ids: HelpMenuIds): MenuSubmenu<A> {
  return {
    menu: 'Help' as A['menu'],
    title: HELP_TUTORIALS_TITLE,
    has: among(...helpTutorialIds(ids)),
    prefix: HELP_TUTORIAL_PREFIX,
  }
}
