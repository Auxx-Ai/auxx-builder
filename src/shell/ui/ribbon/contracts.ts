/**
 * The ribbon's contracts: what an app tells the shell's one ribbon component. Each app declares its
 * tabs and groups as data here (`RibbonAppSpec`, in the app's own `ribbon-tabs.ts`); the buttons
 * and list rows come from the action registry (`toolbar.tab`, `ribbon`, `home` on
 * `ActionDefinition`), gathered by `ribbonModel` (`src/shell/actions/ribbon-places.ts`), so the
 * ribbon, File, Search and the context menu read one list and cannot disagree.
 *
 * Types only, and one pure helper (`lendRibbon`): no React rendering here.
 */
import type { ReactNode } from 'react'
import type { RibbonActions, RibbonGroupSpec, ShownRibbonTab } from '../../actions/ribbon-places'
import type { SwitchDocumentKind } from '../app-switcher'

// The model's input types live beside `ribbonModel` (no import from `actions` back into `ui`).
export type { RibbonActions, RibbonGroupSpec, ShownRibbonTab }

/**
 * One tab of an app's ribbon (R5): its id (`toolbar.tab`, `ribbon.tab`), its name and its groups
 * in order. `S` is the app's state type, for `visible`.
 */
export interface RibbonTabSpec<S = unknown> {
  id: string
  label: string
  groups: readonly RibbonGroupSpec[]
  /**
   * Whether the tab is shown now (absent: always). On a sheet the builder's Build tab gives way to
   * Sheet (builder tabs; the view capabilities decide).
   */
  visible?: (state: S) => boolean
  /** The app tab open while none was chosen yet; absent on every tab: the first one shown. */
  opensFirst?: boolean
}

/**
 * A contextual tab (R10): shown while `when` holds on the app's state (a wall selected, a sketch
 * session or Edit form running), after the app's tabs, with the action bar's amber at its top edge.
 * It opens by itself when it appears; when it goes, the tab open before comes back (the ribbon
 * component keeps that).
 */
export interface RibbonContextualTabSpec<S = unknown> extends Omit<RibbonTabSpec<S>, 'visible'> {
  when: (state: S) => boolean
  /** An edit session's tab: the ribbon comes back to it after a command of another tab runs. */
  session?: boolean
}

/**
 * A button row of the app's own that takes the place of the tabs while a mode runs (ribbon-toolbar
 * .md, Behaviour: "while walking, the button row shows Walk's controls only"): the tab row shows
 * one tab named `label` in the contextual tabs' amber, the button row `content`, and the tab open
 * before comes back when it goes. Shown collapsed too, so the mode's controls stay at hand.
 */
export interface RibbonExclusiveRow {
  /** The tab's id (`data-ribbon-tab`, `data-ribbon-exclusive`). */
  id: string
  label: string
  content: ReactNode
  /** Leaves the mode: the phone dock's first button while it runs. */
  exit?: { label: string; run: () => void }
}

/**
 * An app's ribbon table (R4, R5): the app (its workspace tile and saved ribbon state), its tabs in
 * order, its contextual tabs, and what the tab row's docks hold (R11). The shell adds its own
 * Project tab inside a project (M6); an app does not list it.
 */
export interface RibbonAppSpec<S = unknown> {
  app: SwitchDocumentKind
  tabs: readonly RibbonTabSpec<S>[]
  contextual: readonly RibbonContextualTabSpec<S>[]
  /** At the tab row's start, after the Sidebar toggle and before File (R11). */
  docksStart?: ReactNode
  /** At the tab row's end, before the Inspector toggle: the builder's View ▾ and Walk (R11). */
  docksEnd?: ReactNode
  /**
   * The tab row's first control, the app's left panel toggle (R11: Objects in the builder, Sidebar
   * in the PDF app and the Estimator). Each app lends its own, as only it knows its panel.
   */
  sidebarToggle?: ReactNode
  /** The tab row's last control, after the collapse chevron: the Inspector toggle (R11). */
  inspectorToggle?: ReactNode
  /** While set, the only tab and button row (`RibbonExclusiveRow`: Walk's controls). */
  exclusiveRow?: RibbonExclusiveRow
}

/**
 * What an app lends the shell for its ribbon (the `ribbon` value slot, `ShellValueSlots`), beside
 * `menus`, `title` and `brand`: the tabs shown now (the app evaluated `visible` and `when`), the
 * resolved actions and the docks. Made by `lendRibbon`; the shell never sees the app's state.
 */
export interface LentRibbon<I = unknown> {
  app: SwitchDocumentKind
  /** The app's visible tabs, then its active contextual tabs, in order. */
  tabs: readonly ShownRibbonTab[]
  actions: RibbonActions<I>
  docksStart?: ReactNode
  docksEnd?: ReactNode
  /** The app's left panel toggle, first on the tab row (`RibbonAppSpec.sidebarToggle`, R11). */
  sidebarToggle?: ReactNode
  /** The app's Inspector toggle, last on the tab row (`RibbonAppSpec.inspectorToggle`, R11). */
  inspectorToggle?: ReactNode
  /** The app's mode row in place of the tabs (`RibbonAppSpec.exclusiveRow`, Walk). */
  exclusiveRow?: RibbonExclusiveRow
  /**
   * The description the tooltip card shows under a button's name (R8): the action's help row
   * (`ActionDefinition.help.text`) or another line. Absent: the card shows the button's `title`
   * where it differs from its name.
   */
  describe?: (id: string) => string | undefined
  /**
   * Content of the app's own after a group's buttons, by `tab:group` (a group with `content` in its
   * spec): fields and check rows (`ribbon-fields.tsx`) a session lends with its state.
   */
  groupContent?: Readonly<Record<string, ReactNode>>
  /**
   * A choice of the app's own in the settings tile, directly below Dark mode (PDF appearance): the
   * shell has no idea what it means, so the app lends its words and state.
   */
  settingsChoice?: RibbonSettingsChoice
  /**
   * Escape in the ribbon returns to the canvas (Behaviour): focuses the app's shown canvas and says
   * whether one took the focus (`focusShownCanvas`). Absent, or false: the ribbon blurs its
   * control.
   */
  focusCanvas?: () => boolean
}

/** A row of the settings tile opening a submenu of radio items, the current one on its right. */
export interface RibbonSettingsChoice {
  id: string
  label: string
  icon?: unknown
  value: string
  /**
   * `short`: the option's name on the row while it is the current one, where its label would not
   * fit beside the row's own (the row never wraps); the submenu keeps the label.
   */
  options: readonly { value: string; label: string; short?: string }[]
  onChange: (value: string) => void
}

/** The key of a group's lent content (`LentRibbon.groupContent`). */
export const ribbonGroupKey = (tab: string, group: string) => `${tab}:${group}`

/** The tabs of `spec` shown in `state`: visible app tabs, then active contextual tabs (R10). */
export function shownRibbonTabs<S>(spec: RibbonAppSpec<S>, state: S): ShownRibbonTab[] {
  return [
    ...spec.tabs
      .filter((tab) => tab.visible?.(state) !== false)
      .map((tab) => ({
        id: tab.id,
        label: tab.label,
        groups: tab.groups,
        contextual: false,
        ...(tab.opensFirst ? { opensFirst: true } : {}),
      })),
    ...spec.contextual
      .filter((tab) => tab.when(state))
      .map((tab) => ({
        id: tab.id,
        label: tab.label,
        groups: tab.groups,
        contextual: true,
        ...(tab.session ? { session: true } : {}),
      })),
  ]
}

/** The value an app lends for its ribbon (`AppBarProps.ribbon`), from its spec, state and actions. */
export function lendRibbon<S, I>(
  spec: RibbonAppSpec<S>,
  state: S,
  actions: RibbonActions<I>,
  describe?: (id: string) => string | undefined,
): LentRibbon<I> {
  return {
    app: spec.app,
    tabs: shownRibbonTabs(spec, state),
    actions,
    ...(spec.docksStart !== undefined ? { docksStart: spec.docksStart } : {}),
    ...(spec.docksEnd !== undefined ? { docksEnd: spec.docksEnd } : {}),
    ...(spec.sidebarToggle !== undefined ? { sidebarToggle: spec.sidebarToggle } : {}),
    ...(spec.inspectorToggle !== undefined ? { inspectorToggle: spec.inspectorToggle } : {}),
    ...(spec.exclusiveRow ? { exclusiveRow: spec.exclusiveRow } : {}),
    ...(describe ? { describe } : {}),
  }
}
